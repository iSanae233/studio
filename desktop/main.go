// Sandclave Studio as a desktop app: the Studio web app, shown in the
// system's webview by Wails v2.
//
// The web app is the whole UI. This program only adds what a browser tab
// cannot do on its own:
//   - the local proxy (proxy.go), so the app reaches a runtime over HTTP, a
//     Unix socket or a Windows named pipe without any CORS setup;
//   - the optional local runtime and its private workspaces (workspaces.go);
//   - a window that remembers its size, position and maximised state
//     (window.go).
//
// Everything else the app remembers (connections, language, theme) the web
// app keeps in the webview's localStorage, exactly as it does in a browser.
package main

import (
	"context"
	"crypto/sha256"
	"embed"
	"fmt"
	"io/fs"
	"log"
	"os"
	goruntime "runtime"
	"strings"
	"sync/atomic"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// The production build of ../web, copied here by `make web`.
//
//go:embed all:frontend/dist
var embedded embed.FS

// The app icon. Windows takes it from the .exe's resources
// (rsrc_windows_*.syso, made from winres/ with `make winres`); Linux and
// macOS are handed it here.
//
//go:embed winres/icon256.png
var appIcon []byte

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"
var distribution = "standard"

// onReadyHooks run once the page has loaded; only test builds add any.
var onReadyHooks []func(context.Context)

// wantFrameless decides whether the window drops the native title bar. On
// Windows and Linux it does: a native caption bar clashes with the app's own
// top bar, which then carries the minimise, maximise and close buttons and drags
// the window. macOS keeps the title bar the desktop draws.
// SANDCLAVE_STUDIO_FRAMELESS=1 or 0 overrides either way.
func wantFrameless() bool {
	switch os.Getenv("SANDCLAVE_STUDIO_FRAMELESS") {
	case "1", "true", "yes":
		return true
	case "0", "false", "no":
		return false
	}
	return goruntime.GOOS == "windows" || goruntime.GOOS == "linux"
}

// wantLinuxGPUPolicy chooses WebKitGTK's hardware acceleration policy on Linux.
// It defaults to WebviewGpuPolicyNever to avoid WebKitGTK + Mesa EGL/Gallium
// teardown heap corruption on close; SANDCLAVE_STUDIO_GPU can override it.
func wantLinuxGPUPolicy() linux.WebviewGpuPolicy {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("SANDCLAVE_STUDIO_GPU"))) {
	case "1", "true", "yes", "always":
		return linux.WebviewGpuPolicyAlways
	case "ondemand", "on-demand", "auto":
		return linux.WebviewGpuPolicyOnDemand
	default:
		return linux.WebviewGpuPolicyNever
	}
}

func main() {
	// Windows setup invokes the installed target binary as the desktop
	// user. Do not start a webview, connect to a runtime or open a project.
	if len(os.Args) == 2 && os.Args[1] == "--install-microsandbox" {
		base, err := appDataDir()
		if err == nil {
			err = desktopMSB.install(context.Background(), base)
		}
		if err != nil {
			log.Print(err)
			os.Exit(1)
		}
		return
	}
	if distribution != "portable" {
		cleanupOldUpdateFiles()
	}

	assets, err := fs.Sub(embedded, "frontend/dist")
	if err != nil {
		log.Fatal(err)
	}
	index, err := fs.ReadFile(assets, "index.html")
	if err != nil {
		log.Fatal("the web app is not embedded: run `make web` before building")
	}

	dataDir, err := appDataDir()
	if err != nil {
		log.Fatal(err)
	}
	instanceID := "dev.sandclave.studio"
	if distribution == "portable" {
		lockPath, err := portableDataPath(dataDir)
		if err != nil {
			log.Fatal(err)
		}
		instanceID += fmt.Sprintf(".portable.%x", sha256.Sum256([]byte(lockPath)))
	}
	state := loadWindowState(dataDir)
	var ctx context.Context
	var closing atomic.Bool
	proxy := newProxy()
	if distribution == "portable" {
		proxy.desktop.secrets = nil
	}
	locals := newWorkspaces(dataDir)
	proxy.desktop.workspaces = locals
	var forceQuit atomic.Bool
	proxy.desktop.quit = func(c context.Context) {
		forceQuit.Store(true)
		runtime.Quit(c)
	}
	frameless := wantFrameless()
	proxy.desktop.frameless = frameless
	// The app's own close button: quit the Wails loop (which triggers
	// OnBeforeClose to save the window state once).
	proxy.desktop.close = func(c context.Context) {
		runtime.Quit(c)
	}

	err = wails.Run(&options.App{
		Title:     "Sandclave Studio",
		Width:     state.Width,
		Height:    state.Height,
		MinWidth:  minWidth,
		MinHeight: minHeight,
		// Without the native title bar the web app draws the window controls
		// in its own top bar (see wantFrameless).
		Frameless: frameless,
		WindowStartState: func() options.WindowStartState {
			if state.Maximised {
				return options.Maximised
			}
			return options.Normal
		}(),
		AssetServer: &assetserver.Options{
			Assets:     assets,
			Handler:    proxy,
			Middleware: localeMiddleware(index, systemLocale()),
		},
		// The light theme's page background, for the first paint. The web app
		// sends its own background whenever the theme changes, so a resize
		// never shows a different colour at the edges.
		BackgroundColour: &options.RGBA{R: 246, G: 243, B: 238, A: 255},
		OnStartup: func(c context.Context) {
			ctx = c
			proxy.desktop.setContext(c)
		},
		OnDomReady: func(c context.Context) {
			if state.HasPosition && !state.Maximised {
				runtime.WindowSetPosition(c, state.X, state.Y)
			}
			for _, hook := range onReadyHooks {
				hook(c)
			}
		},
		OnBeforeClose: func(c context.Context) bool {
			if !forceQuit.Load() && locals.keepRunning() {
				runtime.WindowHide(c)
				return true
			}
			if !closing.CompareAndSwap(false, true) {
				return true
			}
			proxy.desktop.clearContext()
			saveWindowState(dataDir, currentWindowState(c, state))
			return false
		},
		OnShutdown: func(context.Context) {
			locals.shutdown()
			proxy.tcp.CloseIdleConnections()
		},
		// A second launch brings the running window forward instead of
		// opening another.
		SingleInstanceLock: &options.SingleInstanceLock{
			UniqueId: instanceID,
			OnSecondInstanceLaunch: func(options.SecondInstanceData) {
				if ctx == nil || closing.Load() {
					return
				}
				runtime.WindowUnminimise(ctx)
				runtime.WindowShow(ctx)
			},
		},
		Windows: &windows.Options{
			// localStorage (connections, language, theme) lives here rather
			// than in a folder named after the executable.
			WebviewUserDataPath: dataDir,
		},
		Mac: &mac.Options{
			About: &mac.AboutInfo{Title: "Sandclave Studio", Message: version, Icon: appIcon},
		},
		// The Linux program name (which also names the webview's data folder)
		// is set in prgname_linux.go, before GTK starts.
		Linux: &linux.Options{
			Icon:             appIcon,
			WebviewGpuPolicy: wantLinuxGPUPolicy(),
		},
	})
	if err != nil {
		log.Fatal(err)
	}
}

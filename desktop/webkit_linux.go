//go:build linux

package main

// Avoids the WebKitWebProcess exit-time heap-corruption crash
// (`free(): corrupted unsorted chunks` in libEGL_mesa / libgallium TLS
// destructors during process teardown, WebKit Bug #305909 / #303336) by
// keeping WebKitGTK on CPU Skia and shared-memory buffers whenever GPU
// hardware acceleration is disabled (the Linux default).

import (
	"os"

	"github.com/wailsapp/wails/v2/pkg/options/linux"
)

var linuxSoftwareWebKitEnv = []struct {
	key string
	val string
}{
	// Force Skia CPU workers instead of SkiaGPUWorker / SkiaGLContext EGL TLS.
	{"WEBKIT_SKIA_ENABLE_CPU_RENDERING", "1"},
	// Keep WebKitGTK 2.50/2.52 AcceleratedBackingStore on shared memory; do NOT
	// set WEBKIT_DISABLE_DMABUF_RENDERER=1, which returns nullptr and SIGSEGVs.
	{"WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1"},
	// Prevent WebKitWebProcess's startup eglInitialize() probe from opening
	// /dev/dri/renderD* and spawning Mesa libgallium driver threads.
	{"LIBGL_ALWAYS_SOFTWARE", "1"},
}

func configureLinuxWebKitEnv(
	gpuPolicy linux.WebviewGpuPolicy,
	lookup func(string) (string, bool),
	setenv func(string, string) error,
) {
	if gpuPolicy != linux.WebviewGpuPolicyNever {
		return
	}
	for _, entry := range linuxSoftwareWebKitEnv {
		if _, exists := lookup(entry.key); !exists {
			_ = setenv(entry.key, entry.val)
		}
	}
}

func init() {
	configureLinuxWebKitEnv(wantLinuxGPUPolicy(), os.LookupEnv, os.Setenv)
}

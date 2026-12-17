package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCompareVersions(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"v0.1.0", "v0.1.0", 0},
		{"0.1.0", "v0.1.0", 0},
		{"v0.2.0", "v0.1.0", 1},
		{"v0.10.0", "v0.2.0", 1},
		{"v1.0.0", "v1.0.0-rc.1", 1},
		{"v1.0.0-rc.2", "v1.0.0-rc.1", 1},
		{"v0.1.0", "v0.2.0", -1},
	}
	for _, c := range cases {
		if got := compareVersions(c.a, c.b); got != c.want {
			t.Errorf("compareVersions(%q, %q) = %d, want %d", c.a, c.b, got, c.want)
		}
	}
	if isSemver("dev") || isSemver("7f51afb") {
		t.Fatal("dev/sha strings must not parse as semver")
	}
	if !isSemver("v1.2.3-beta.1") {
		t.Fatal("v1.2.3-beta.1 should parse as semver")
	}
}

func TestAssetNameAndSHA256Sums(t *testing.T) {
	if got := assetNameFor("windows", "arm64", "v0.3.0"); got != "sandclave-studio-v0.3.0-windows-arm64-setup.exe" {
		t.Fatalf("windows/arm64 asset = %q", got)
	}
	if got := assetNameFor("darwin", "arm64", "v0.3.0"); got != "sandclave-studio-darwin-arm64.tar.gz" {
		t.Fatalf("darwin/arm64 asset = %q", got)
	}
	if got := assetNameFor("darwin", "amd64", "v0.3.0"); got != "" {
		t.Fatalf("unexpected darwin/amd64 asset = %q", got)
	}
	if got := assetNameFor("linux", "amd64", "v0.3.0"); got != "sandclave-studio-linux-amd64.tar.gz" {
		t.Fatalf("linux/amd64 asset = %q", got)
	}
	if got := assetNameFor("freebsd", "amd64", "v0.3.0"); got != "" {
		t.Fatalf("unexpected freebsd asset = %q", got)
	}

	sums := parseSHA256Sums(strings.Repeat("a", 64) + "  ./sandclave-studio-linux-amd64.tar.gz\n" +
		strings.Repeat("b", 64) + " *sandclave-studio-v0.3.0-windows-amd64-setup.exe\n")
	if sums["sandclave-studio-linux-amd64.tar.gz"] != strings.Repeat("a", 64) {
		t.Fatalf("linux sum = %+v", sums)
	}
	if sums["sandclave-studio-v0.3.0-windows-amd64-setup.exe"] != strings.Repeat("b", 64) {
		t.Fatalf("windows sum = %+v", sums)
	}
}

func makeTarGz(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, body := range files {
		hdr := &tar.Header{
			Name:     name,
			Mode:     0o755,
			Size:     int64(len(body)),
			Typeflag: tar.TypeReg,
		}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write(body); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func shaHex(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

func TestUpdaterCheckAndApply(t *testing.T) {
	payload := makeTarGz(t, map[string][]byte{
		"./sandclave-studio": []byte("new-binary-payload-v0.2.0"),
		"./install.sh":       []byte("#!/bin/sh\n"),
	})
	sumLine := shaHex(payload) + "  sandclave-studio-linux-amd64.tar.gz\n"

	var srvURL string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/sandclave/studio/releases/latest":
			_ = json.NewEncoder(w).Encode(githubRelease{
				TagName: "v0.2.0",
				HTMLURL: "https://github.com/sandclave/studio/releases/tag/v0.2.0",
				Body:    "Release notes for v0.2.0",
				Assets: []githubReleaseAsset{
					{Name: "sandclave-studio-linux-amd64.tar.gz", BrowserDownloadURL: srvURL + "/dl/linux"},
					{Name: "SHA256SUMS.txt", BrowserDownloadURL: srvURL + "/dl/sums"},
				},
			})
		case "/dl/sums":
			_, _ = w.Write([]byte(sumLine))
		case "/dl/linux":
			_, _ = w.Write(payload)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	srvURL = srv.URL

	dir := t.TempDir()
	exe := filepath.Join(dir, "sandclave-studio")
	if err := os.WriteFile(exe, []byte("old-binary"), 0o755); err != nil {
		t.Fatal(err)
	}

	u := &updater{
		repo:           defaultUpdateRepo,
		apiBase:        srv.URL,
		currentVersion: "v0.1.0",
		goos:           "linux",
		goarch:         "amd64",
		exePath:        exe,
		httpClient:     srv.Client(),
		downloadClient: srv.Client(),
	}
	u.st = u.baseStatus()

	relaunched := make(chan string, 1)
	quitCalled := make(chan bool, 1)
	u.relaunch = func(exePath, _ string, _ string) error {
		relaunched <- exePath
		return nil
	}

	st, err := u.check(context.Background())
	if err != nil {
		t.Fatalf("check: %v", err)
	}
	if !st.UpdateAvailable || st.LatestVersion != "v0.2.0" || !st.CanSelfUpdate {
		t.Fatalf("unexpected check status: %+v", st)
	}

	if err := u.apply(context.Background(), func() { quitCalled <- true }); err != nil {
		t.Fatalf("apply: %v", err)
	}
	gotExe := <-relaunched
	<-quitCalled
	if gotExe != exe {
		t.Fatalf("relaunch exe = %q, want %q", gotExe, exe)
	}
	gotBytes, err := os.ReadFile(exe)
	if err != nil || string(gotBytes) != "new-binary-payload-v0.2.0" {
		t.Fatalf("updated binary = %q (%v)", gotBytes, err)
	}
}

func TestUpdaterRejectsChecksumMismatchAndTarTraversal(t *testing.T) {
	payload := []byte("corrupted-exe")
	var srvURL string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/sandclave/studio/releases/latest":
			_ = json.NewEncoder(w).Encode(githubRelease{
				TagName: "v0.3.0",
				Assets: []githubReleaseAsset{
					{Name: "sandclave-studio-v0.3.0-windows-amd64-setup.exe", BrowserDownloadURL: srvURL + "/dl/win"},
					{Name: "SHA256SUMS.txt", BrowserDownloadURL: srvURL + "/dl/sums"},
				},
			})
		case "/dl/sums":
			_, _ = w.Write([]byte(strings.Repeat("0", 64) + "  sandclave-studio-v0.3.0-windows-amd64-setup.exe\n"))
		case "/dl/win":
			_, _ = w.Write(payload)
		}
	}))
	defer srv.Close()
	srvURL = srv.URL

	dir := t.TempDir()
	exe := filepath.Join(dir, "sandclave-studio.exe")
	_ = os.WriteFile(exe, []byte("original"), 0o600)

	u := &updater{
		repo:           defaultUpdateRepo,
		apiBase:        srv.URL,
		currentVersion: "v0.1.0",
		goos:           "windows",
		goarch:         "amd64",
		exePath:        exe,
		httpClient:     srv.Client(),
		downloadClient: srv.Client(),
	}
	u.st = u.baseStatus()
	if _, err := u.check(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := u.apply(context.Background(), nil); err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatalf("expected checksum mismatch error, got %v", err)
	}
	if b, _ := os.ReadFile(exe); string(b) != "original" {
		t.Fatalf("original binary was modified on checksum failure: %q", b)
	}

	// Archive with path traversal must fail cleanly.
	evilArchive := filepath.Join(t.TempDir(), "evil.tar.gz")
	_ = os.WriteFile(evilArchive, makeTarGz(t, map[string][]byte{"../../evil": []byte("x")}), 0o600)
	if err := extractTarGzSafe(evilArchive, filepath.Join(t.TempDir(), "out")); err == nil {
		t.Fatal("expected tar path traversal error")
	}
}

func TestUpdaterFallsBackToLatestReleasePageOnRateLimit(t *testing.T) {
	payload := makeTarGz(t, map[string][]byte{
		"./sandclave-studio": []byte("new-binary-from-web-fallback-v0.2.0"),
	})
	sumLine := shaHex(payload) + "  sandclave-studio-linux-amd64.tar.gz\n"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/sandclave/studio/releases/latest":
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"API rate limit exceeded"}`))
		case "/sandclave/studio/releases/latest":
			http.Redirect(w, r, "/sandclave/studio/releases/tag/v0.2.0", http.StatusFound)
		case "/sandclave/studio/releases/tag/v0.2.0":
			t.Fatal("fallback must not download the full HTML release page")
		case "/sandclave/studio/releases/download/v0.2.0/SHA256SUMS.txt":
			_, _ = w.Write([]byte(sumLine))
		case "/sandclave/studio/releases/download/v0.2.0/sandclave-studio-linux-amd64.tar.gz":
			if r.Method == http.MethodHead {
				w.WriteHeader(http.StatusOK)
				return
			}
			_, _ = w.Write(payload)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dir := t.TempDir()
	exe := filepath.Join(dir, "sandclave-studio")
	if err := os.WriteFile(exe, []byte("old-binary"), 0o755); err != nil {
		t.Fatal(err)
	}

	u := &updater{
		repo:           defaultUpdateRepo,
		apiBase:        srv.URL,
		webBase:        srv.URL,
		currentVersion: "v0.1.0",
		goos:           "linux",
		goarch:         "amd64",
		exePath:        exe,
		httpClient:     srv.Client(),
		downloadClient: srv.Client(),
	}
	u.st = u.baseStatus()
	relaunched := make(chan string, 1)
	quitCalled := make(chan bool, 1)
	u.relaunch = func(exePath, _ string, _ string) error {
		relaunched <- exePath
		return nil
	}

	st, err := u.check(context.Background())
	if err != nil {
		t.Fatalf("check via web fallback: %v", err)
	}
	wantReleaseURL := srv.URL + "/sandclave/studio/releases/tag/v0.2.0"
	if !st.UpdateAvailable || st.LatestVersion != "v0.2.0" || !st.CanSelfUpdate || st.ReleaseURL != wantReleaseURL {
		t.Fatalf("unexpected fallback status: %+v", st)
	}

	if err := u.apply(context.Background(), func() { quitCalled <- true }); err != nil {
		t.Fatalf("apply via web fallback: %v", err)
	}
	if <-relaunched != exe {
		t.Fatal("expected relaunch")
	}
	<-quitCalled
	gotBytes, err := os.ReadFile(exe)
	if err != nil || string(gotBytes) != "new-binary-from-web-fallback-v0.2.0" {
		t.Fatalf("updated binary = %q (%v)", gotBytes, err)
	}
}

func TestWindowsInstallerUpdate(t *testing.T) {
	const tag = "v0.4.0-rc.1"
	for _, arch := range []string{"amd64", "arm64"} {
		t.Run(arch, func(t *testing.T) {
			name := "sandclave-studio-" + tag + "-windows-" + arch + "-setup.exe"
			payload := []byte("verified NSIS installer")
			var base string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/repos/sandclave/studio/releases/latest":
					if arch == "arm64" {
						w.WriteHeader(http.StatusForbidden)
						return
					}
					_ = json.NewEncoder(w).Encode(githubRelease{TagName: tag, Assets: []githubReleaseAsset{
						{Name: name, BrowserDownloadURL: base + "/download/" + name},
						{Name: "SHA256SUMS.txt", BrowserDownloadURL: base + "/download/SHA256SUMS.txt"},
					}})
				case "/sandclave/studio/releases/latest":
					http.Redirect(w, r, "/sandclave/studio/releases/tag/"+tag, http.StatusFound)
				case "/download/SHA256SUMS.txt", "/sandclave/studio/releases/download/" + tag + "/SHA256SUMS.txt":
					_, _ = w.Write([]byte(shaHex(payload) + "  " + name + "\n"))
				case "/download/" + name, "/sandclave/studio/releases/download/" + tag + "/" + name:
					_, _ = w.Write(payload)
				default:
					http.NotFound(w, r)
				}
			}))
			defer srv.Close()
			base = srv.URL
			exe := filepath.Join(t.TempDir(), "sandclave-studio.exe")
			if err := os.WriteFile(exe, []byte("original"), 0600); err != nil {
				t.Fatal(err)
			}
			u := &updater{repo: defaultUpdateRepo, apiBase: base, webBase: base, currentVersion: "v0.3.0", goos: "windows", goarch: arch,
				exePath: exe, httpClient: srv.Client(), downloadClient: srv.Client()}
			st, err := u.check(t.Context())
			if err != nil || !st.UpdateAvailable || !st.CanSelfUpdate || st.AssetName != name || u.expectedSHA != shaHex(payload) {
				t.Fatalf("unexpected installer selection: %+v %v", st, err)
			}
			var installer string
			u.startSetup = func(path, current string) error {
				if filepath.Base(path) != name || current != exe {
					t.Fatalf("incorrect setup paths: %q %q", path, current)
				}
				installer = path
				return nil
			}
			quit := make(chan struct{})
			if err := u.apply(t.Context(), func() { close(quit) }); err != nil {
				t.Fatal(err)
			}
			if installer == "" {
				t.Fatal("no installer handed off")
			}
			defer os.RemoveAll(filepath.Dir(installer))
			select {
			case <-quit:
			case <-time.After(3 * time.Second):
				t.Fatal("Studio did not request shutdown")
			}
			if got, err := os.ReadFile(installer); err != nil || !bytes.Equal(got, payload) {
				t.Fatal("installer removed before handoff", err)
			}
			if got, err := os.ReadFile(exe); err != nil || string(got) != "original" {
				t.Fatal("installer overwrote the running executable", err)
			}
		})
	}
}

func TestWindowsInstallerFailures(t *testing.T) {
	for _, tag := range []string{"", "v1.2.3-../../unsafe", "v1.2.3+unsafe:tag"} {
		if name := assetNameFor("windows", "amd64", tag); name != "" {
			t.Fatal(name)
		}
	}
	payload := []byte("installer")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(payload) }))
	defer srv.Close()
	u := &updater{goos: "windows", downloadClient: srv.Client(), downloadURL: srv.URL,
		st: updateStatus{UpdateAvailable: true, CanSelfUpdate: true, AssetName: assetNameFor("windows", "amd64", "v1.2.3")}}
	var staged string
	u.startSetup = func(path, _ string) error { staged = path; return os.ErrPermission }
	if err := u.apply(t.Context(), nil); err == nil || !strings.Contains(err.Error(), "missing Windows installer checksum") || staged != "" {
		t.Fatal("unchecked installer accepted", err)
	}
	u.expectedSHA = shaHex(payload)
	if err := u.apply(t.Context(), nil); err != os.ErrPermission || staged == "" || u.status().Applying {
		t.Fatal("helper startup failure did not reset update state", err)
	}
	if _, err := os.Stat(staged); !os.IsNotExist(err) {
		t.Fatal("stale installer", err)
	}
}

func TestPortableUpdateUsesZIP(t *testing.T) {
	previous := distribution
	distribution = "portable"
	t.Cleanup(func() { distribution = previous })
	for _, fallback := range []bool{false, true} {
		const tag = "v0.4.0"
		const name = "sandclave-studio-v0.4.0-windows-arm64-portable.zip"
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/repos/sandclave/studio/releases/latest":
				if fallback {
					w.WriteHeader(http.StatusForbidden)
					return
				}
				_ = json.NewEncoder(w).Encode(githubRelease{TagName: tag, Assets: []githubReleaseAsset{
					{Name: name, BrowserDownloadURL: "https://example.com/" + name},
				}})
			case "/sandclave/studio/releases/latest":
				http.Redirect(w, r, "/sandclave/studio/releases/tag/"+tag, http.StatusFound)
			case "/sandclave/studio/releases/download/" + tag + "/" + name:
				w.WriteHeader(http.StatusOK)
			case "/sandclave/studio/releases/download/" + tag + "/SHA256SUMS.txt":
				_, _ = w.Write([]byte(strings.Repeat("a", 64) + "  " + name + "\n"))
			default:
				http.NotFound(w, r)
			}
		}))
		u := &updater{repo: defaultUpdateRepo, apiBase: srv.URL, webBase: srv.URL,
			currentVersion: "v0.3.0", goos: "windows", goarch: "arm64",
			httpClient: srv.Client(), downloadClient: srv.Client()}
		st, err := u.check(t.Context())
		srv.Close()
		if err != nil || !st.UpdateAvailable || st.CanSelfUpdate || st.AssetName != name {
			t.Fatalf("fallback=%t: %+v, %v", fallback, st, err)
		}
	}
}

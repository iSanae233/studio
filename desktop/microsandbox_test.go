package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMicrosandboxOffline(t *testing.T) {
	data := map[string]string{"msb.exe": "application", "libkrunfw.dll": "firmware"}
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	r := &msbRelease{Files: map[string]string{}}
	sum := func(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }
	for name, body := range data {
		r.Files[name] = sum(body)
		if err := tw.WriteHeader(&tar.Header{Name: name, Size: int64(len(body)), Mode: 0644}); err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(tw, body); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	r.Archive = sum(buf.String())
	archive := filepath.Join(t.TempDir(), "runtime.tar.gz")
	if err := os.WriteFile(archive, buf.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	dst := t.TempDir()
	if err := r.materialize(archive, dst); err != nil {
		t.Fatal(err)
	}
	for name, want := range data {
		b, err := os.ReadFile(filepath.Join(dst, "microsandbox", name))
		if err != nil || string(b) != want {
			t.Fatal(name, err)
		}
	}
	reject := func(message string) {
		t.Helper()
		fresh := t.TempDir()
		if err := r.materialize(archive, fresh); err == nil || !strings.Contains(err.Error(), message) {
			t.Fatalf("expected %q, got %v", message, err)
		}
		if entries, err := os.ReadDir(fresh); err != nil || len(entries) != 0 {
			t.Fatal("partial installation", err)
		}
	}
	r.Files["libkrunfw.dll"] = sum("different firmware")
	reject("libkrunfw.dll")
	r.Files["libkrunfw.dll"] = sum(data["libkrunfw.dll"])
	delete(r.Files, "msb.exe")
	reject("unexpected")
	r.Files["msb.exe"] = sum(data["msb.exe"])
	if err := os.WriteFile(archive, []byte("damaged"), 0600); err != nil {
		t.Fatal(err)
	}
	reject("archive SHA-256")
	if err := os.Remove(archive); err != nil {
		t.Fatal(err)
	}
	if err := r.materialize(archive, t.TempDir()); !os.IsNotExist(err) {
		t.Fatalf("missing local archive: %v", err)
	}
}

func TestMicrosandboxLayout(t *testing.T) {
	dir := t.TempDir()
	contents := filepath.Join(dir, "Sandclave Studio.app", "Contents")
	for exe, base := range map[string]string{
		filepath.Join(contents, "MacOS", "sandclave-studio"): filepath.Join(contents, "Resources"),
		filepath.Join(dir, "sandclave-studio.exe"):           filepath.Join(dir, "bundle"),
		filepath.Join(dir, "sandclave-studio"):               filepath.Join(dir, "bundle"),
	} {
		if got := msbArchivePath(exe); got != filepath.Join(base, "microsandbox", "runtime.tar.gz") {
			t.Errorf("unexpected path for %q: %q", exe, got)
		}
	}
	if msbArchivePath("relative.exe") != "" {
		t.Fatal("resolved relative runner path")
	}
}

func TestMicrosandboxTargets(t *testing.T) {
	if len(msbManifest.Targets) != 3 || msbManifest.Version == "" {
		t.Fatal("unexpected release manifest")
	}
	for _, key := range []string{"windows/amd64", "windows/arm64", "darwin/arm64"} {
		r := msbManifest.Targets[key]
		if r == nil || len(r.Files) != 2 || len(r.Archive) != 64 {
			t.Fatal(key)
		}
		t.Run(r.Target, func(t *testing.T) {
			dir := os.Getenv("SANDCLAVE_TEST_MSB_ARCHIVES")
			if dir == "" {
				t.Skip("set SANDCLAVE_TEST_MSB_ARCHIVES to check local release archives")
			}
			if err := r.materialize(filepath.Join(dir, "microsandbox-"+r.Target+".tar.gz"), t.TempDir()); err != nil {
				t.Fatal(err)
			}
		})
	}
}

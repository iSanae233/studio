package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type releaseTransport func(*http.Request) (*http.Response, error)

func (fn releaseTransport) RoundTrip(req *http.Request) (*http.Response, error) { return fn(req) }

func TestMicrosandboxInstall(t *testing.T) {
	data := map[string]string{"msb.exe": "application", "libkrunfw.dll": "firmware"}
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	r := &msbRelease{target: "windows-aarch64", files: map[string]string{}}
	sum := func(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }
	for name, body := range data {
		r.files[name] = sum(body)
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
	r.archive = sum(buf.String())
	client := &http.Client{Transport: releaseTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() != "https://github.com/superradcompany/microsandbox/releases/download/"+msbVersion+"/microsandbox-windows-aarch64.tar.gz" {
			t.Fatal(req.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(buf.Bytes()))}, nil
	})}
	base := t.TempDir()
	if err := r.fetch(t.Context(), client, base); err != nil {
		t.Fatal(err)
	}
	// A corrupt update must not replace the installed pair.
	buf.WriteString("invalid")
	if err := r.fetch(t.Context(), client, base); err == nil || !strings.Contains(err.Error(), "SHA-256") {
		t.Fatal(err)
	}
	dst := t.TempDir()
	if err := r.materialize(base, dst); err != nil {
		t.Fatal(err)
	}
	for name, want := range data {
		b, err := os.ReadFile(filepath.Join(dst, "microsandbox", name))
		if err != nil || string(b) != want {
			t.Fatal(name, err)
		}
	}
	// Tampered or mismatched firmware is never exposed to the launcher.
	if err := os.WriteFile(filepath.Join(r.dir(base), "libkrunfw.dll"), []byte("modified"), 0600); err != nil {
		t.Fatal(err)
	}
	fresh := t.TempDir()
	if err := r.materialize(base, fresh); err == nil {
		t.Fatal("accepted tampered firmware")
	}
	if entries, err := os.ReadDir(fresh); err != nil || len(entries) != 0 {
		t.Fatal("partial installation", err)
	}
}

func TestMicrosandboxTargets(t *testing.T) {
	if msbFor("darwin", "amd64") != nil || msbFor("linux", "amd64") != nil {
		t.Fatal("unexpected download target")
	}
	for _, pair := range [][2]string{{"windows", "amd64"}, {"windows", "arm64"}, {"darwin", "arm64"}} {
		r := msbFor(pair[0], pair[1])
		if r == nil || len(r.files) != 2 || len(r.archive) != 64 {
			t.Fatal(pair)
		}
		t.Run(r.target, func(t *testing.T) {
			if os.Getenv("SANDCLAVE_TEST_MSB_DOWNLOADS") != "1" {
				t.Skip("opt in to verified release downloads")
			}
			base := t.TempDir()
			if err := r.install(t.Context(), base); err != nil {
				t.Fatal(err)
			}
			if err := r.materialize(base, t.TempDir()); err != nil {
				t.Fatal(err)
			}
		})
	}
}

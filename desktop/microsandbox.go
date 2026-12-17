package main

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"time"
)

// Pin both GitHub's archive digest and the two files we will actually run.
// Revalidate the private copy on every Studio launch, including after updates.
const msbVersion = "v0.8.5"

type msbRelease struct {
	target, archive string
	files           map[string]string
}

func msbFor(goos, arch string) *msbRelease {
	switch goos + "/" + arch {
	case "windows/amd64":
		return &msbRelease{"windows-x86_64", "3bb2a14098c31b83be35ba91c95d59c411d0ddb0e6e62939183122d6c6957ac2", map[string]string{
			"msb.exe":       "e056d6732745c1147de4dda31d5d54e058e5e74e2826e99e455ca827c8dab7b8",
			"libkrunfw.dll": "5ff96ce38df10a14e40b66550623b6fcca65282b171e3944f613af4c2a4fe54a",
		}}
	case "windows/arm64":
		return &msbRelease{"windows-aarch64", "86afddcae2e1532bd66c33ef4edf7a0502659714ae4052bab85d9eadc60d478e", map[string]string{
			"msb.exe":       "144b27c34670694662256b9bf603eb19a49a99fa4dd1b919b607edf3229b8e44",
			"libkrunfw.dll": "4e0d07950a6d840ca4b9c6b3dab88650c720223b6522cffde651665a631175ed",
		}}
	case "darwin/arm64":
		return &msbRelease{"darwin-aarch64", "5dc0644162ea8793f9e6e37c5162315d7b727f0adbf4019147f7734d191fdbe9", map[string]string{
			"msb":               "fded4dd9bfd43f029b627fc3579809b9fc755db2918e6f17f94e381e6e6910cc",
			"libkrunfw.5.dylib": "0577bf422af7c3d080b52ae25dce0d0f2a365139af34fd0870e4632f60d93384",
		}}
	}
	return nil
}

var desktopMSB = msbFor(runtime.GOOS, runtime.GOARCH)

func (r *msbRelease) dir(base string) string {
	return filepath.Join(base, "microsandbox", msbVersion+"-"+r.target)
}

func (r *msbRelease) present(base string) bool {
	for name := range r.files {
		info, err := os.Lstat(filepath.Join(r.dir(base), name))
		if err != nil || !info.Mode().IsRegular() {
			return false
		}
	}
	return true
}

func (r *msbRelease) install(ctx context.Context, base string) error {
	if r == nil {
		return errors.New("unsupported Microsandbox target")
	}
	client := &http.Client{Timeout: 2 * time.Minute, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if req.URL.Scheme != "https" || len(via) > 5 {
			return errors.New("invalid release redirect")
		}
		return nil
	}}
	return r.fetch(ctx, client, base)
}

func (r *msbRelease) fetch(ctx context.Context, client *http.Client, base string) error {
	parent := filepath.Dir(r.dir(base))
	if err := os.MkdirAll(parent, 0700); err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(parent, ".setup-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	archive := filepath.Join(tmp, "release.tar.gz")
	url := "https://github.com/superradcompany/microsandbox/releases/download/" + msbVersion + "/microsandbox-" + r.target + ".tar.gz"
	sum, err := downloadToFile(ctx, client, version, url, archive, 64<<20)
	if err != nil {
		return fmt.Errorf("Microsandbox download failed: %w", err)
	}
	if sum != r.archive {
		return errors.New("Microsandbox archive SHA-256 mismatch")
	}
	staged := filepath.Join(tmp, "verified")
	if err := os.Mkdir(staged, 0700); err != nil {
		return err
	}
	if err := r.extract(archive, staged); err != nil {
		return err
	}
	// A failed download never removes an existing installation. Keep the
	// previous directory until the complete replacement is published.
	dest := r.dir(base)
	old := filepath.Join(tmp, "old")
	if err := os.Rename(dest, old); err != nil && !os.IsNotExist(err) {
		return err
	}
	if err := os.Rename(staged, dest); err != nil {
		_ = os.Rename(old, dest)
		return err
	}
	return nil
}

func (r *msbRelease) extract(archive, dir string) error {
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	tr := tar.NewReader(io.LimitReader(gz, 128<<20))
	n := 0
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if h.Typeflag != tar.TypeReg || r.files[h.Name] == "" {
			return errors.New("unexpected Microsandbox archive entry")
		}
		if err := r.writeVerified(dir, h.Name, tr); err != nil {
			return err
		}
		n++
	}
	if n != len(r.files) {
		return errors.New("incomplete Microsandbox archive")
	}
	return nil
}

func (r *msbRelease) writeVerified(dir, name string, src io.Reader) error {
	f, err := os.OpenFile(filepath.Join(dir, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0700)
	if err != nil {
		return err
	}
	hash := sha256.New()
	_, err = io.Copy(io.MultiWriter(hash, f), io.LimitReader(src, 80<<20))
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if hex.EncodeToString(hash.Sum(nil)) != r.files[name] {
		return fmt.Errorf("Microsandbox SHA-256 mismatch for %s", name)
	}
	return nil
}

// Copy only the two known files into a fresh private directory. In particular
// do not allow other DLLs from the installation directory into the loader path.
func (r *msbRelease) materialize(base, sandbox string) error {
	tmp, err := os.MkdirTemp(sandbox, ".msb-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	root, err := os.OpenRoot(r.dir(base))
	if err != nil {
		return err
	}
	defer root.Close()
	for name := range r.files {
		f, err := root.Open(name)
		if err != nil {
			return err
		}
		err = r.writeVerified(tmp, name, f)
		f.Close()
		if err != nil {
			return err
		}
	}
	return os.Rename(tmp, filepath.Join(sandbox, "microsandbox"))
}

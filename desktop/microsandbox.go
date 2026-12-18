package main

import (
	"archive/tar"
	"compress/gzip"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
)

// The build and the offline launcher use the same release pins.
//
//go:embed microsandbox.json
var msbPins []byte

type msbRelease struct {
	Target  string
	Archive string
	Files   map[string]string
}

var msbManifest = func() (m struct {
	Version string
	Targets map[string]*msbRelease
}) {
	if err := json.Unmarshal(msbPins, &m); err != nil {
		panic(err)
	}
	return m
}()

var desktopMSB = msbManifest.Targets[runtime.GOOS+"/"+runtime.GOARCH]

func msbArchivePath(exe string) string {
	if !filepath.IsAbs(exe) {
		return ""
	}
	if app := appBundleRoot(exe); app != "" {
		return filepath.Join(app, "Contents", "Resources", "microsandbox", "runtime.tar.gz")
	}
	return filepath.Join(filepath.Dir(exe), "bundle", "microsandbox", "runtime.tar.gz")
}

// Extract only the pinned pair into a fresh private directory. Preserve the
// original Mach-O signatures and keep unrelated DLLs out of the loader path.
func (r *msbRelease) materialize(archive, sandbox string) error {
	tmp, err := os.MkdirTemp(sandbox, ".msb-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	if err := r.extract(archive, tmp); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(sandbox, "microsandbox"))
}

func (r *msbRelease) extract(archive, dir string) error {
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	sum := sha256.New()
	const maxArchive = 64 << 20
	nread, err := io.Copy(sum, io.LimitReader(f, maxArchive+1))
	if err != nil {
		return err
	}
	if nread > maxArchive || hex.EncodeToString(sum.Sum(nil)) != r.Archive {
		return errors.New("Microsandbox archive SHA-256 mismatch")
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return err
	}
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
		if h.Typeflag != tar.TypeReg || r.Files[h.Name] == "" || h.Size > 80<<20 {
			return errors.New("unexpected Microsandbox archive entry")
		}
		if err := r.writeVerified(dir, h.Name, tr); err != nil {
			return err
		}
		n++
	}
	if n != len(r.Files) {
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
	if hex.EncodeToString(hash.Sum(nil)) != r.Files[name] {
		return fmt.Errorf("Microsandbox SHA-256 mismatch for %s", name)
	}
	return nil
}

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

func prepareRuntimeCommand(cmd *exec.Cmd) {
	exe, err := os.Executable()
	if err != nil || runtime.GOARCH != "arm64" {
		return
	}
	version, err := unix.Sysctl("kern.osproductversion")
	if err != nil {
		return
	}
	if bin := macNovaNix(exe, version); bin != "" {
		cmd.Env = append(cmd.Env, "SANDCLAVE_STUDIO_NOVA_NIX="+bin)
	}
}

func macNovaNix(exe, version string) string {
	// The pinned Mach-O targets macOS 26. Older systems keep host Nix.
	major, _, _ := strings.Cut(version, ".")
	if n, err := strconv.Atoi(major); err != nil || n < 26 {
		return ""
	}
	if app := appBundleRoot(exe); app != "" {
		return filepath.Join(app, "Contents", "Resources", "nova-nix", "bin", "nova-nix")
	}
	// make build stages the distribution beside the development executable.
	return filepath.Join(filepath.Dir(exe), "bundle", "nova-nix", "bin", "nova-nix")
}

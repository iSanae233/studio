package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

// Exercise the same Windows API as msb image load under the filtered
// workspace environment. This needs neither Microsandbox nor a hypervisor.
func TestWorkspaceProgramData(t *testing.T) {
	if os.Args[len(os.Args)-1] == "check-program-data" {
		for _, key := range []string{"SystemDrive", "ProgramData"} {
			if os.Getenv(key) == "" {
				t.Errorf("missing %s", key)
			}
		}
		if os.Getenv("OPENAI_API_KEY") != "" || os.Getenv("MSB_HOME") != "" {
			t.Error("inherited a provider key or user sandbox configuration")
		}
		exe, err := os.Executable()
		if err != nil {
			t.Fatal(err)
		}
		want := filepath.Join(filepath.Dir(exe), "bundle", "nova-nix", "bin", "nova-nix.exe")
		if os.Getenv("SANDCLAVE_STUDIO_NOVA_NIX") != want {
			t.Fatal("runtime did not receive the installed Nova-Nix path")
		}
		path, err := windows.KnownFolderPath(windows.FOLDERID_ProgramData, 0)
		if err != nil || !strings.EqualFold(path, os.Getenv("ProgramData")) {
			t.Fatalf("cannot resolve the system ProgramData directory: %v", err)
		}
		return
	}
	t.Setenv("OPENAI_API_KEY", "test-only")
	t.Setenv("MSB_HOME", "test-only")
	t.Setenv("SANDCLAVE_STUDIO_NOVA_NIX", "untrusted.exe")
	m := newWorkspaces(t.TempDir())
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	m.executable = exe
	cmd := m.command(t.TempDir(), "-test.run=^TestWorkspaceProgramData$", "--", "check-program-data")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("workspace environment: %v\n%s", err, out)
	}
}

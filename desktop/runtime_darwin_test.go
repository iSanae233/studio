package main

import "testing"

func TestWorkspaceMacNovaNix(t *testing.T) {
	const app = "/Applications/Sandclave Studio.app/Contents/"
	const exe = app + "MacOS/sandclave-studio"
	for _, version := range []string{"", "unknown", "15.7", "14.6.1"} {
		if got := macNovaNix(exe, version); got != "" {
			t.Errorf("macOS %q should use host Nix, got %q", version, got)
		}
	}
	for _, version := range []string{"26.0", "26.1.2", "27"} {
		if got := macNovaNix(exe, version); got != app+"Resources/nova-nix/bin/nova-nix" {
			t.Errorf("macOS %q evaluator path %q", version, got)
		}
	}
	if got := macNovaNix("/dev build/sandclave-studio", "26.0"); got != "/dev build/bundle/nova-nix/bin/nova-nix" {
		t.Errorf("development evaluator path %q", got)
	}
}

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

func prepareRuntimeCommand(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	// The installed evaluator lives beside Studio, outside the workspace.
	// Pass an absolute path only to this child. Never change the user's PATH.
	if exe, err := os.Executable(); err == nil {
		bin := filepath.Join(filepath.Dir(exe), "bundle", "nova-nix", "bin", "nova-nix.exe")
		cmd.Env = append(cmd.Env, "SANDCLAVE_STUDIO_NOVA_NIX="+bin)
	}
	// Microsandbox resolves FOLDERID_ProgramData for its managed config
	// even on a local image load. Windows may expand %SystemDrive% in the
	// known-folder path. Inherit the system locations, including redirects.
	for _, key := range []string{"SystemDrive", "ProgramData", "ALLUSERSPROFILE", "windir"} {
		if v, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+v)
		}
	}
}

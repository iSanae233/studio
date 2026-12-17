package main

import (
	"os"
	"os/exec"
	"syscall"
)

func prepareRuntimeCommand(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	// Microsandbox resolves FOLDERID_ProgramData for its managed config
	// even on a local image load. Windows may expand %SystemDrive% in the
	// known-folder path. Inherit the system locations, including redirects.
	for _, key := range []string{"SystemDrive", "ProgramData", "ALLUSERSPROFILE", "windir"} {
		if v, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+v)
		}
	}
}

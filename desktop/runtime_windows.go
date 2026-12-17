package main

import (
	"os/exec"
	"syscall"
)

func prepareRuntimeCommand(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true} }

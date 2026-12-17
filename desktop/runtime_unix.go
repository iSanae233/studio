//go:build !windows

package main

import "os/exec"

func prepareRuntimeCommand(cmd *exec.Cmd) {}

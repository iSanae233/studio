//go:build !windows && !darwin

package main

import "os/exec"

func prepareRuntimeCommand(cmd *exec.Cmd) {}

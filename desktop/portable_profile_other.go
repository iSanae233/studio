//go:build !windows

package main

import "path/filepath"

func portableDataPath(path string) (string, error) {
	return filepath.EvalSymlinks(path)
}

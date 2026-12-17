//go:build !windows && (!cgo || (!darwin && !linux))

package main

func systemLocale() string { return "" }

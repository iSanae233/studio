//go:build !bundled

package main

import "embed"

// Unpaired development and unit-test builds remain remote clients.
var runtimeBundle embed.FS
var sandboxBundle embed.FS

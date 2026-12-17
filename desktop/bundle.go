//go:build bundled

package main

import "embed"

//go:embed bundle/sandclave bundle/revision bundle/LICENSE bundle/NOTICE
var runtimeBundle embed.FS

//go:build linux

package main

import (
	"testing"

	"github.com/wailsapp/wails/v2/pkg/options/linux"
)

func TestWantLinuxGPUPolicy(t *testing.T) {
	t.Setenv("SANDCLAVE_STUDIO_GPU", "")
	if got := wantLinuxGPUPolicy(); got != linux.WebviewGpuPolicyNever {
		t.Fatalf("default policy = %v, want WebviewGpuPolicyNever", got)
	}

	for _, raw := range []string{"1", "true", "yes", "always", "ALWAYS"} {
		t.Setenv("SANDCLAVE_STUDIO_GPU", raw)
		if got := wantLinuxGPUPolicy(); got != linux.WebviewGpuPolicyAlways {
			t.Fatalf("policy(%q) = %v, want WebviewGpuPolicyAlways", raw, got)
		}
	}

	for _, raw := range []string{"ondemand", "on-demand", "auto"} {
		t.Setenv("SANDCLAVE_STUDIO_GPU", raw)
		if got := wantLinuxGPUPolicy(); got != linux.WebviewGpuPolicyOnDemand {
			t.Fatalf("policy(%q) = %v, want WebviewGpuPolicyOnDemand", raw, got)
		}
	}

	for _, raw := range []string{"0", "false", "never", "unknown"} {
		t.Setenv("SANDCLAVE_STUDIO_GPU", raw)
		if got := wantLinuxGPUPolicy(); got != linux.WebviewGpuPolicyNever {
			t.Fatalf("policy(%q) = %v, want WebviewGpuPolicyNever", raw, got)
		}
	}
}

func TestConfigureLinuxWebKitEnv(t *testing.T) {
	t.Run("sets software WebKit defaults when GPU policy is Never", func(t *testing.T) {
		env := map[string]string{}
		configureLinuxWebKitEnv(
			linux.WebviewGpuPolicyNever,
			func(k string) (string, bool) { v, ok := env[k]; return v, ok },
			func(k, v string) error { env[k] = v; return nil },
		)

		want := map[string]string{
			"WEBKIT_SKIA_ENABLE_CPU_RENDERING": "1",
			"WEBKIT_DMABUF_RENDERER_FORCE_SHM": "1",
			"LIBGL_ALWAYS_SOFTWARE":            "1",
		}
		if len(env) != len(want) {
			t.Fatalf("env = %+v, want %+v", env, want)
		}
		for k, w := range want {
			if env[k] != w {
				t.Fatalf("env[%q] = %q, want %q", k, env[k], w)
			}
		}
		if _, hasDisable := env["WEBKIT_DISABLE_DMABUF_RENDERER"]; hasDisable {
			t.Fatal("must not set WEBKIT_DISABLE_DMABUF_RENDERER (causes nullptr SIGSEGV in WebKitGTK 2.50/2.52)")
		}
	})

	t.Run("preserves pre-existing user overrides", func(t *testing.T) {
		env := map[string]string{
			"WEBKIT_SKIA_ENABLE_CPU_RENDERING": "0",
			"LIBGL_ALWAYS_SOFTWARE":            "",
		}
		configureLinuxWebKitEnv(
			linux.WebviewGpuPolicyNever,
			func(k string) (string, bool) { v, ok := env[k]; return v, ok },
			func(k, v string) error { env[k] = v; return nil },
		)
		if env["WEBKIT_SKIA_ENABLE_CPU_RENDERING"] != "0" {
			t.Fatalf("overwrote WEBKIT_SKIA_ENABLE_CPU_RENDERING: %q", env["WEBKIT_SKIA_ENABLE_CPU_RENDERING"])
		}
		if env["LIBGL_ALWAYS_SOFTWARE"] != "" {
			t.Fatalf("overwrote empty LIBGL_ALWAYS_SOFTWARE: %q", env["LIBGL_ALWAYS_SOFTWARE"])
		}
		if env["WEBKIT_DMABUF_RENDERER_FORCE_SHM"] != "1" {
			t.Fatalf("expected WEBKIT_DMABUF_RENDERER_FORCE_SHM=1, got %q", env["WEBKIT_DMABUF_RENDERER_FORCE_SHM"])
		}
	})

	t.Run("does not alter env when GPU policy is Always or OnDemand", func(t *testing.T) {
		for _, pol := range []linux.WebviewGpuPolicy{linux.WebviewGpuPolicyAlways, linux.WebviewGpuPolicyOnDemand} {
			env := map[string]string{}
			configureLinuxWebKitEnv(
				pol,
				func(k string) (string, bool) { v, ok := env[k]; return v, ok },
				func(k, v string) error { env[k] = v; return nil },
			)
			if len(env) != 0 {
				t.Fatalf("policy %v unexpectedly set env: %+v", pol, env)
			}
		}
	})
}

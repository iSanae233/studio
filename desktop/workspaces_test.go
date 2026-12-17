package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWorkspaceBoundary(t *testing.T) {
	m := newWorkspaces(t.TempDir())
	m.revision = "test"
	for _, bad := range []string{"../other", "/home", "a/b", ".", "", "Name", `..\other`} {
		if err := m.change(t.Context(), "create", bad, false); err == nil || err.Error() != "invalid workspace name" {
			t.Fatal(bad, err)
		}
	}
	p := new(localProcess)
	_, _ = p.Write([]byte(`{"msg":"config load failed","err":"secret"}`))
	if p.problem == "" || strings.Contains(p.problem, "secret") {
		t.Fatal("unsafe startup diagnosis")
	}
	if _, _, err := m.resolve("missing"); err == nil {
		t.Fatal("unknown workspace resolved")
	}
}

func TestPairedWorkspace(t *testing.T) {
	m := newWorkspaces(t.TempDir())
	if m.revision == "" {
		t.Skip("requires -tags bundled")
	}
	defer m.shutdown()
	proxy := newProxy()
	proxy.desktop.workspaces = m
	call := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/__af"+path, strings.NewReader(body))
		req.Header.Set("X-AF-Target", "studio://personal")
		req.Header.Set("Authorization", "Bearer wrong")
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		proxy.ServeHTTP(res, req)
		return res
	}
	change := func(action, name string) {
		t.Helper()
		if err := m.change(t.Context(), action, name, false); err != nil {
			t.Fatal(err)
		}
	}
	change("create", "personal")
	dir := filepath.Join(m.root(), "personal")
	if _, err := os.Stat(filepath.Join(dir, "data", "sandclave.db")); err != nil {
		t.Fatal(err)
	}
	if err := m.change(t.Context(), "create", "personal", false); err == nil {
		t.Fatal("duplicate creation")
	}
	first := m.running["personal"]
	change("open", "personal")
	if first != m.running["personal"] {
		t.Fatal("duplicate server")
	}
	for _, path := range []string{"/admin/api/state", "/admin/api/studio/catalog", "/admin/api/studio/agents/echo", "/__desktop/workspaces"} {
		res := call("GET", path, "")
		if res.Code != 200 || strings.Contains(res.Body.String(), first.token) {
			t.Fatalf("%s: %d", path, res.Code)
		}
	}
	chat := call("POST", "/admin/api/studio/chat", `{"agent":"echo","thread":"paired","text":"hello"}`)
	if chat.Code != 200 || !strings.Contains(chat.Body.String(), "echo: hello") {
		t.Fatalf("chat %d: %.400s", chat.Code, chat.Body.String())
	}
	change("create", "second")
	if err := m.change(t.Context(), "background", "", true); err != nil || !m.keepRunning() {
		t.Fatal("background", err)
	}
	res := call("POST", "/admin/api/runtime/restart", `{"confirm":true}`)
	if res.Code >= 300 {
		t.Fatal(res.Code, res.Body.String())
	}
	deadline := time.Now().Add(10 * time.Second)
	for {
		if _, token, err := m.resolve("personal"); err == nil && token != first.token {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("no replacement process")
		}
		time.Sleep(50 * time.Millisecond)
	}
	change("stop", "personal")
	if res := call("GET", "/admin/api/state", ""); res.Code == 200 {
		t.Fatal("stopped proxy forwarded")
	}
	if _, _, err := m.resolve("second"); err != nil {
		t.Fatal(err)
	}
	change("open", "personal")
	// A closed parent control pipe must not leave the server behind.
	m.mu.Lock()
	orphan := m.running["personal"]
	m.mu.Unlock()
	_ = orphan.control.Close()
	select {
	case <-orphan.done:
	case <-time.After(10 * time.Second):
		t.Fatal("server ignored parent EOF")
	}
	change("stop", "personal")
	if err := os.WriteFile(filepath.Join(dir, "sandclave.yaml"), []byte("invalid: ["), 0600); err != nil {
		t.Fatal(err)
	}
	if err := m.change(t.Context(), "open", "personal", false); err == nil {
		t.Fatal("invalid config accepted")
	}
	status, err := m.status()
	if err != nil || !strings.Contains(status.Items[0].Error, "sandclave.yaml") || status.Items[0].Running {
		t.Fatal(status, err)
	}
}

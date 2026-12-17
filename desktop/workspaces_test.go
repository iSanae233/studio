package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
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
	if desktopMSB != nil {
		// go test normally puts the executable outside the staging directory.
		m.msbArchive = filepath.Join("bundle", "microsandbox", "runtime.tar.gz")
	}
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
	waitShell := func(want string) {
		t.Helper()
		deadline := time.Now().Add(150 * time.Second)
		for {
			var state struct {
				Shell          string `json:"studio_shell"`
				TraceDetails   bool   `json:"studio_trace_details"`
				DefaultDetails bool   `json:"studio_trace_details_default"`
			}
			res := call("GET", "/admin/api/state", "")
			if err := json.Unmarshal(res.Body.Bytes(), &state); err != nil {
				t.Fatal(err)
			}
			if !state.TraceDetails || !state.DefaultDetails {
				t.Fatal("paired workspace did not advertise default operation details")
			}
			if strings.HasSuffix(state.Shell, ":"+want) {
				return
			}
			if !strings.HasSuffix(state.Shell, ":starting") || time.Now().After(deadline) {
				t.Fatalf("shell state %q, want %s", state.Shell, want)
			}
			time.Sleep(100 * time.Millisecond)
		}
	}
	change("create", "personal")
	if desktopMSB != nil && !m.msbReady {
		t.Fatal("could not unpack bundled Microsandbox")
	}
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
	for _, path := range []string{"/admin/api/state", "/admin/api/studio/catalog", "/admin/api/studio/agents/assistant", "/__desktop/workspaces"} {
		res := call("GET", path, "")
		if res.Code != 200 || strings.Contains(res.Body.String(), first.token) {
			t.Fatalf("%s: %d", path, res.Code)
		}
	}
	var memory struct {
		Profiles []struct {
			Name   string
			Live   bool
			Agents []string
			Stores []struct{ Name string }
		}
	}
	memoryResponse := call("GET", "/admin/api/studio/memory", "")
	if memoryResponse.Code != 200 || json.Unmarshal(memoryResponse.Body.Bytes(), &memory) != nil || len(memory.Profiles) != 1 {
		t.Fatal("expected one editable memory profile")
	}
	profile := memory.Profiles[0]
	if profile.Name != "default" || !profile.Live || len(profile.Agents) != 1 || profile.Agents[0] != "assistant" ||
		len(profile.Stores) != 2 || profile.Stores[0].Name != "dialogue" || profile.Stores[1].Name != "facts" {
		t.Fatal("desktop assistant needs both stores on its live default profile")
	}
	chat := call("POST", "/admin/api/studio/chat", `{"agent":"assistant","thread":"paired","text":"hello"}`)
	if chat.Code != 200 || !strings.Contains(chat.Body.String(), "Choose a chat model") {
		t.Fatalf("chat %d: %.400s", chat.Code, chat.Body.String())
	}
	// Run package resolution separately so the baseline probe needs no Nix.
	testNix := os.Getenv("SANDCLAVE_TEST_NIX") == "1"
	if os.Getenv("SANDCLAVE_TEST_SHELL") == "1" || testNix {
		waitShell("ready")
		change("stop", "personal")
		loop := filepath.Join(dir, "loops", "assistant.ts")
		original, err := os.ReadFile(loop)
		if err != nil {
			t.Fatal(err)
		}
		command, opts, want := "wget -T 10 -qO- https://example.com | head -c 256", "", "Example Domain"
		if testNix {
			command, opts, want = "hello", `, {packages: ["hello"]}`, "Hello, world!"
		}
		script := `// af-prelude-version: 2
function loop(): void {
  while (true) {
    const msg = session.inbox();
    const result = msg.text === "next" ? shell.run("echo ordinary") : shell.run("` + command + `"` + opts + `);
    session.send(result.stdout);
  }
}`
		if err := os.WriteFile(loop, []byte(script), 0600); err != nil {
			t.Fatal(err)
		}
		change("open", "personal")
		waitShell("ready")
		res := call("POST", "/admin/api/studio/chat", `{"agent":"assistant","thread":"shell","text":"hello"}`)
		if res.Code != 200 || !strings.Contains(res.Body.String(), want) {
			t.Fatalf("shell chat %d: %.900s", res.Code, res.Body.String()[max(0, res.Body.Len()-900):])
		}
		trace := call("GET", "/admin/api/studio/trace/assistant/shell", "")
		var snapshot struct {
			Events []struct {
				Kind, Op, Text, Capture string
				ExitCode                *int `json:"exit_code"`
			}
		}
		if err := json.Unmarshal(trace.Body.Bytes(), &snapshot); err != nil {
			t.Fatal(err)
		}
		var input, output bool
		for _, ev := range snapshot.Events {
			if (ev.Kind == "turn.start" || ev.Kind == "reply" || ev.Op == "session.send") && ev.Text != "" {
				t.Fatal("operation details captured message or reply text")
			}
			if ev.Op != "shell.run" || ev.Capture != "details" {
				continue
			}
			if ev.Kind == "op.start" {
				var opts struct {
					Cmd      string
					Packages []string
				}
				input = json.Unmarshal([]byte(ev.Text), &opts) == nil && opts.Cmd == command &&
					(!testNix || strings.Join(opts.Packages, ",") == "hello")
			}
			if ev.Kind == "op.end" {
				output = ev.ExitCode != nil && *ev.ExitCode == 0 && strings.Contains(ev.Text, want)
			}
		}
		if !input || !output {
			t.Fatalf("missing shell trace details (input=%v, output=%v, events=%d)", input, output, len(snapshot.Events))
		}
		next := call("POST", "/admin/api/studio/chat", `{"agent":"assistant","thread":"shell","text":"next","trace_details":false}`)
		if next.Code != 200 || !strings.Contains(next.Body.String(), "ordinary") || strings.Contains(next.Body.String(), "echo ordinary") || !strings.Contains(next.Body.String(), `"capture":"off"`) {
			t.Fatal("explicit opt-out did not suppress shell details")
		}
		again := call("POST", "/admin/api/studio/chat", `{"agent":"assistant","thread":"shell","text":"next"}`)
		if again.Code != 200 || !strings.Contains(again.Body.String(), "echo ordinary") {
			t.Fatal("a one-turn override changed the workspace default")
		}
		change("stop", "personal")
		if err := os.WriteFile(loop, original, 0600); err != nil {
			t.Fatal(err)
		}
		change("open", "personal")
		first = m.running["personal"]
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
	// Deliberately lose the private installation. Never pick a host
	// executable from PATH, and keep non-shell agents usable.
	change("stop", "second")
	bin := filepath.Join(filepath.Dir(m.executable), "sandbox")
	if runtime.GOOS == "linux" && os.Geteuid() != 0 && os.Getenv("SANDCLAVE_TEST_SHELL") == "1" {
		// Missing guest networking must leave rootless offline gVisor usable.
		if err := os.Remove(filepath.Join(bin, "studio-net")); err != nil {
			t.Fatal(err)
		}
		change("open", "personal")
		waitShell("offline")
		change("stop", "personal")
	}
	if err := os.Rename(bin, bin+"-missing"); err != nil {
		t.Fatal(err)
	}
	change("open", "personal")
	waitShell("unavailable")
	checkShellFailureLog(t, proxy)
	chat = call("POST", "/admin/api/studio/chat", `{"agent":"assistant","thread":"offline","text":"still here"}`)
	if chat.Code != 200 || !strings.Contains(chat.Body.String(), "Choose a chat model") {
		t.Fatalf("missing sandbox broke assistant setup, status %d", chat.Code)
	}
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

// Open Logs after startup has failed, using the Windows response bridge on
// every test host. The warning must be in the replay, even for a quiet child.
func checkShellFailureLog(t *testing.T, p *proxy) {
	t.Helper()
	p.streams = &streamBridge{}
	defer p.streams.shutdown()
	res := call(t, p, "GET", "/__af/admin/api/logs", "studio://personal", "", map[string]string{"Accept": "text/event-stream"})
	id := res.Header().Get(streamHeader)
	if res.Code != 200 || id == "" {
		t.Fatalf("log handshake failed: %d", res.Code)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	var replay strings.Builder
	for ctx.Err() == nil {
		req := httptest.NewRequestWithContext(ctx, "GET", streamPath, nil)
		req.Header.Set(streamHeader, id)
		rec := httptest.NewRecorder()
		p.ServeHTTP(rec, req)
		if rec.Code != 200 {
			t.Fatalf("log read failed: %d", rec.Code)
		}
		replay.Write(rec.Body.Bytes())
		if strings.Contains(replay.String(), "Studio shell unavailable stage=") {
			return
		}
	}
	t.Fatal("startup check failed but its warning was missing from Logs")
}

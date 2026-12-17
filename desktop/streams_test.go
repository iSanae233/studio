package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const streamPath = "/__af/__desktop/stream"

// Use a recorder that is only inspected after ServeHTTP returns, as on Windows.
func TestDesktopStreamIdleThenLive(t *testing.T) {
	send := make(chan struct{})
	stopped := make(chan struct{})
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer private" || r.URL.Path != "/admin/api/logs" {
			http.Error(w, "bad request", 401)
			return
		}
		defer close(stopped)
		w.Header().Set("Content-Type", "text/event-stream")
		w.(http.Flusher).Flush()
		select {
		case <-send:
			io.WriteString(w, "data: live\n\n")
			w.(http.Flusher).Flush()
		case <-r.Context().Done():
			return
		}
		<-r.Context().Done()
	}))
	defer up.Close()
	defer up.CloseClientConnections()
	p := newProxy()
	p.streams = &streamBridge{}
	defer p.streams.shutdown()
	tg, _ := parseTarget(up.URL)
	p.desktop.workspaces = &workspaces{running: map[string]*localProcess{
		"personal": {target: tg, token: "private"},
	}}
	opened := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		opened <- call(t, p, "GET", "/__af/admin/api/logs", "studio://personal", "", map[string]string{"Accept": "text/event-stream"})
	}()
	var id string
	select {
	case res := <-opened:
		id = res.Header().Get(streamHeader)
		if res.Code != 200 || id == "" || res.Body.Len() != 0 {
			t.Fatalf("bad handshake: %d %q", res.Code, res.Body.String())
		}
	case <-time.After(3 * time.Second):
		t.Fatal("waiting for the first line blocked the handshake")
	}
	h := map[string]string{streamHeader: id}
	if res := call(t, p, "GET", streamPath, "", "", nil); res.Code != 410 {
		t.Fatal("missing handle accepted")
	}
	if res := call(t, p, "GET", streamPath, "", "", map[string]string{streamHeader: id, "Sec-Fetch-Site": "cross-site"}); res.Code != 403 {
		t.Fatal("cross-site read accepted")
	}
	close(send)
	if res := call(t, p, "GET", streamPath, "", "", h); res.Body.String() != "data: live\n\n" {
		t.Fatalf("live chunk: %q", res.Body.String())
	}
	if res := call(t, p, "DELETE", streamPath, "", "", h); res.Code != 204 {
		t.Fatalf("cancel: %d", res.Code)
	}
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		t.Fatal("leaked upstream log subscription")
	}
}

func TestDesktopStreamFiniteAndRejected(t *testing.T) {
	payload := "data: " + strings.Repeat("消息", 12000) + "\n\n"
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer valid" {
			http.Error(w, "denied", 401)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		io.WriteString(w, payload)
	}))
	defer up.Close()
	p := newProxy()
	p.streams = &streamBridge{}
	defer p.streams.shutdown()
	h := map[string]string{"Accept": "text/event-stream"}
	const path = "/__af/admin/api/studio/chat"
	if res := call(t, p, "POST", path, up.URL, "{}", h); res.Code != 401 || res.Header().Get(streamHeader) != "" {
		t.Fatal("expected original upstream error without a stream handle")
	}
	h["Authorization"] = "Bearer valid"
	res := call(t, p, "POST", path, up.URL, "{}", h)
	var out strings.Builder
	for {
		chunk := call(t, p, "GET", streamPath, "", "", map[string]string{streamHeader: res.Header().Get(streamHeader)})
		if chunk.Code == 204 {
			break
		}
		if chunk.Code != 200 || chunk.Body.Len() == 0 || chunk.Body.Len() > 32*1024 {
			t.Fatalf("unexpected chunk: status %d, size %d", chunk.Code, chunk.Body.Len())
		}
		out.Write(chunk.Body.Bytes())
	}
	if out.String() != payload {
		t.Fatal("lost or reordered stream bytes")
	}
}

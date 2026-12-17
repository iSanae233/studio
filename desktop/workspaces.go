package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
)

var workspaceName = regexp.MustCompile("^[a-z0-9][a-z0-9_-]{0,47}$")

type workspaceInfo struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	Running bool   `json:"running"`
	Error   string `json:"error,omitempty"`
}

type workspaceStatus struct {
	MissingMSB string          `json:"missing_msb,omitempty"`
	Available  bool            `json:"available"`
	Version    string          `json:"version"`
	Background bool            `json:"background"`
	Items      []workspaceInfo `json:"items"`
}

type localProcess struct {
	cmd     *exec.Cmd
	control io.WriteCloser
	done    chan struct{}
	target  target
	token   string
	problem string // read only after Wait, which joins the stderr copy
}

// Retain only known error categories. Raw log fields and YAML errors can
// include credentials. Once running, the normal admin Logs endpoint is used.
func (p *localProcess) Write(b []byte) (int, error) {
	if len(b) > 8192 {
		return len(b), nil
	}
	var line struct{ Msg string }
	if json.Unmarshal(b, &line) == nil {
		switch line.Msg {
		case "config source", "config load failed":
			p.problem = "Check sandclave.yaml and the loop files."
		case "Studio workspace refused":
			p.problem = "Use file configuration, single-instance mode and a loopback gateway."
		case "runtime store failed":
			p.problem = "Check the workspace data directory and database permissions."
		case "httpd server failed to start":
			p.problem = "Check gateway.listen. Use 127.0.0.1:0 to choose an available port."
		case "admin local listener failed":
			p.problem = "Could not open the private admin connection."
		}
	}
	return len(b), nil
}

func (p *localProcess) exitError() error {
	hint := p.problem
	if hint == "" {
		hint = "Check the workspace folder and reopen."
	}
	return fmt.Errorf("Runtime exited (%d). %s", p.cmd.ProcessState.ExitCode(), hint)
}

// Lifecycle transitions are serialized. Wait closes done before taking mu, so
// an exit can always unblock a readiness or drain wait, even during shutdown.
type workspaces struct {
	installMu                  sync.Mutex
	msbReady                   bool
	mu                         sync.Mutex
	base, revision, executable string
	unpackDir                  string
	running                    map[string]*localProcess
	failures                   map[string]string
	background, closed         bool
}

func newWorkspaces(base string) *workspaces {
	rev, _ := runtimeBundle.ReadFile("bundle/revision")
	_, err := os.Stat(filepath.Join(base, "keep-running"))
	return &workspaces{base: base, revision: string(rev), background: err == nil,
		running: make(map[string]*localProcess), failures: make(map[string]string)}
}

func (m *workspaces) root() string { return filepath.Join(m.base, "workspaces") }

// Materialize a fresh copy from the installed app. Never execute an existing
// workspace file or search PATH for a possibly incompatible server.
func (m *workspaces) unpack() error {
	if m.executable != "" {
		return nil
	}
	if !strings.HasSuffix(m.revision, " "+runtime.GOOS+"/"+runtime.GOARCH) {
		return errors.New("no matching runtime in this build")
	}
	dir, err := os.MkdirTemp(m.base, "runtime-")
	if err != nil {
		return err
	}
	defer func() {
		if m.executable == "" {
			os.RemoveAll(dir)
		}
	}()
	if err := os.CopyFS(dir, runtimeBundle); err != nil {
		return err
	}
	exe := filepath.Join(dir, "bundle", "sandclave")
	if runtime.GOOS == "windows" {
		if err := os.Rename(exe, exe+".exe"); err != nil {
			return err
		}
		exe += ".exe"
	}
	if err := os.Chmod(exe, 0700); err != nil {
		return err
	}
	// The image is embedded. A missing host runner must leave the rest
	// of the workspace usable, including the desktop repair action.
	sandbox := filepath.Join(dir, "bundle", "sandbox")
	if err := os.CopyFS(dir, sandboxBundle); err != nil {
		os.RemoveAll(sandbox)
	} else if desktopMSB != nil {
		m.msbReady = desktopMSB.materialize(m.base, sandbox) == nil
	}
	m.executable = exe
	m.unpackDir = dir
	return nil
}

func (m *workspaces) installMicrosandbox(ctx context.Context) error {
	if desktopMSB == nil || m.revision == "" {
		return errors.New("Microsandbox installation is unavailable on this platform")
	}
	if !m.installMu.TryLock() {
		return errors.New("Microsandbox installation is already running")
	}
	defer m.installMu.Unlock()
	// Never hold the process lifecycle lock during a network download.
	if err := desktopMSB.install(ctx, m.base); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.closed && m.executable != "" && !m.msbReady {
		if err := desktopMSB.materialize(m.base, filepath.Join(m.unpackDir, "bundle", "sandbox")); err != nil {
			return err
		}
		m.msbReady = true
	}
	return nil
}

func (m *workspaces) command(dir string, args ...string) *exec.Cmd {
	cmd := exec.Command(m.executable, args...)
	cmd.Dir = dir
	// Keep the desktop's ambient provider credentials and deployment settings
	// out of local deployments. Configure providers in the workspace itself.
	cmd.Env = []string{}
	for _, key := range []string{"HOME", "PATH", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "USER", "USERPROFILE", "SystemRoot", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR", "LANG", "TZ", "SSL_CERT_FILE", "SSL_CERT_DIR"} {
		if v, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+v)
		}
	}
	prepareRuntimeCommand(cmd)
	return cmd
}

func (m *workspaces) change(ctx context.Context, action, name string, enabled bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed || m.revision == "" {
		return errors.New("local runtime unavailable")
	}
	if action == "background" {
		path := filepath.Join(m.base, "keep-running")
		if enabled {
			if err := os.WriteFile(path, nil, 0600); err != nil {
				return err
			}
		} else if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		m.background = enabled
		return nil
	}
	if !workspaceName.MatchString(name) || !filepath.IsLocal(name) {
		return errors.New("invalid workspace name")
	}
	if action == "stop" {
		m.stop(name)
		return nil
	}
	if action != "open" && action != "create" {
		return errors.New("unknown workspace action")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := m.unpack(); err != nil {
		return err
	}
	if err := os.MkdirAll(m.root(), 0700); err != nil {
		return err
	}
	if info, err := os.Lstat(m.root()); err != nil || !info.IsDir() {
		return errors.New("invalid workspaces directory")
	}
	dir := filepath.Join(m.root(), name)
	if action == "create" {
		if err := os.Mkdir(dir, 0700); err != nil {
			return err
		}
		if err := m.command(dir, "init", "-studio-local", ".").Run(); err != nil {
			os.RemoveAll(dir)
			return fmt.Errorf("cannot initialize workspace: %w", err)
		}
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() {
		return errors.New("workspace folder missing or invalid")
	}
	if m.running[name] != nil {
		return nil
	}
	return m.start(ctx, name)
}

func (m *workspaces) start(ctx context.Context, name string) (err error) {
	delete(m.failures, name)
	defer func() {
		if err != nil {
			m.failures[name] = err.Error()
		}
	}()
	var secret [32]byte
	if _, err = rand.Read(secret[:]); err != nil {
		return err
	}
	p := &localProcess{done: make(chan struct{}), token: hex.EncodeToString(secret[:])}
	p.target.display = "studio://" + name
	socketDir := ""
	if runtime.GOOS == "windows" {
		p.target.kind = "npipe"
		p.target.path = `\\.\pipe\sandclave-studio-` + rand.Text()
	} else {
		socketDir, err = os.MkdirTemp("/tmp", "sc-")
		if err != nil {
			return err
		}
		p.target.kind = "unix"
		p.target.path = filepath.Join(socketDir, "admin.sock")
		defer func() {
			if err != nil {
				os.RemoveAll(socketDir)
			}
		}()
	}
	p.cmd = m.command(filepath.Join(m.root(), name), "run", "-config", ".", "-studio-socket", p.target.path, "-log-format", "json")
	p.cmd.Stderr = p
	p.cmd.WaitDelay = 2 * time.Second
	if p.control, err = p.cmd.StdinPipe(); err != nil {
		return err
	}
	if err = p.cmd.Start(); err != nil {
		p.control.Close()
		return err
	}
	m.running[name] = p
	go func() {
		_ = p.cmd.Wait()
		if socketDir != "" {
			os.RemoveAll(socketDir)
		}
		close(p.done)
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.running[name] != p {
			return
		}
		delete(m.running, name)
		// The runtime requests a supervised restart after the normal drain.
		if p.cmd.ProcessState.ExitCode() == 75 && !m.closed {
			_ = m.start(context.Background(), name)
		} else {
			m.failures[name] = p.exitError().Error()
		}
	}()
	defer func() {
		if err != nil {
			m.stop(name)
		}
	}()
	if _, err = io.WriteString(p.control, p.token); err != nil {
		return err
	}
	return p.ready(ctx)
}

func (p *localProcess) ready(parent context.Context) error {
	ctx, cancel := context.WithTimeout(parent, 15*time.Second)
	defer cancel()
	transport := localTransport(p.target.kind, p.target.path)
	defer transport.CloseIdleConnections()
	for {
		req, _ := http.NewRequestWithContext(ctx, "GET", "http://localhost/admin/api/state", nil)
		req.Header.Set("Authorization", "Bearer "+p.token)
		if res, err := transport.RoundTrip(req); err == nil {
			res.Body.Close()
			if res.StatusCode == http.StatusOK {
				return nil
			}
			return fmt.Errorf("local admin API returned %d", res.StatusCode)
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("runtime startup: %w", ctx.Err())
		case <-p.done:
			return p.exitError()
		case <-time.After(100 * time.Millisecond):
		}
	}
}

func (m *workspaces) stop(name string) {
	if p := m.running[name]; p != nil {
		delete(m.running, name)
		p.control.Close()
		select {
		case <-p.done:
		case <-time.After(15 * time.Second):
			_ = p.cmd.Process.Kill()
			<-p.done
		}
	}
}

func (m *workspaces) shutdown() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.closed = true
	for name := range m.running {
		m.stop(name)
	}
	if m.unpackDir != "" {
		os.RemoveAll(m.unpackDir)
	}
}

func (m *workspaces) keepRunning() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.background && len(m.running) > 0
}

func (m *workspaces) resolve(name string) (target, string, error) {
	if m != nil {
		m.mu.Lock()
		defer m.mu.Unlock()
		if p := m.running[name]; p != nil {
			return p.target, p.token, nil
		}
	}
	return target{}, "", errors.New("workspace is stopped. Open it in Workspaces")
}

func (m *workspaces) status() (workspaceStatus, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := workspaceStatus{Available: m.revision != "", Version: m.revision, Background: m.background, Items: []workspaceInfo{}}
	if desktopMSB != nil && !m.msbReady && (m.executable != "" || !desktopMSB.present(m.base)) {
		s.MissingMSB = msbVersion
	}
	dirs, err := os.ReadDir(m.root())
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return s, err
	}
	for _, entry := range dirs {
		name := entry.Name()
		if entry.IsDir() && workspaceName.MatchString(name) {
			s.Items = append(s.Items, workspaceInfo{name, filepath.Join(m.root(), name), m.running[name] != nil, m.failures[name]})
		}
	}
	return s, nil
}

func (m *workspaces) serve(w http.ResponseWriter, r *http.Request, action string) {
	if m == nil {
		reply(w, workspaceStatus{Items: []workspaceInfo{}})
		return
	}
	if action != "" && r.Method == http.MethodPost {
		var in struct {
			Name    string
			Enabled bool
		}
		if decode(r, 1024, &in) != nil {
			refuse(w, 400, "invalid workspace request")
			return
		}
		var err error
		if action == "/install-microsandbox" {
			err = m.installMicrosandbox(r.Context())
		} else {
			err = m.change(r.Context(), strings.TrimPrefix(action, "/"), in.Name, in.Enabled)
		}
		if err != nil {
			refuse(w, 400, err.Error())
			return
		}
	} else if action != "" || r.Method != http.MethodGet {
		refuse(w, 405, "invalid workspace action")
		return
	}
	s, err := m.status()
	if err != nil {
		refuse(w, 500, err.Error())
		return
	}
	reply(w, s)
}

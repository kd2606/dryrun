from __future__ import annotations

import difflib
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.schemas.attempts import TestCaseResult, TestRunResult

DEFAULT_TIMEOUT_SECONDS = 5.0
MAX_OUTPUT_BYTES = 16 * 1024
MAX_STDOUT_BYTES = 32 * 1024
_TRUNCATION_MARKER = "\n...[output truncated at 16 KB]"
_STDOUT_TRUNCATION_MARKER = "\n...[stdout truncated at 32 KB]"
_MAX_MESSAGE_LENGTH = 2_000


def compute_unified_diff(starter_code: str, code_submitted: str) -> str:
    """Compute a clean unified diff between starter code and user submission."""
    lines = difflib.unified_diff(
        starter_code.splitlines(),
        code_submitted.splitlines(),
        fromfile="starter.js",
        tofile="solution.js",
        lineterm="",
    )
    return "\n".join(lines)


def _build_minimal_env(node_executable: str, tmp_dir: str) -> dict[str, str]:
    """Construct a strict allowlisted env dictionary with zero backend secrets."""
    node_dir = os.path.dirname(node_executable)
    env: dict[str, str] = {
        "NODE_ENV": "test",
        "TEMP": tmp_dir,
        "TMP": tmp_dir,
    }
    if os.name == "nt":
        system_root = os.environ.get("SYSTEMROOT") or os.environ.get("SystemRoot")
        if system_root:
            env["SYSTEMROOT"] = system_root
            env["SystemRoot"] = system_root
            env["WINDIR"] = system_root
            system32 = os.path.join(system_root, "System32")
            env["PATH"] = f"{node_dir};{system32}"
        else:
            env["PATH"] = node_dir
        env["PATHEXT"] = ".EXE;.CMD;.BAT"
    else:
        env["TMPDIR"] = tmp_dir
        env["PATH"] = node_dir
    return env


_PERMISSION_FLAG_RE = re.compile(r"(?<!\S)--permission(?=\s|=|,|$)")
_EXP_PERMISSION_FLAG_RE = re.compile(r"(?<!\S)--experimental-permission(?=\s|=|,|$)")


@lru_cache(maxsize=4)
def _detect_node_sandbox_flags(node_executable: str) -> str:
    """Detect stable --permission vs legacy --experimental-permission flag once per binary."""
    env = {"PATH": os.path.dirname(node_executable), "NODE_ENV": "test"}
    if os.name == "nt":
        system_root = os.environ.get("SYSTEMROOT") or os.environ.get("SystemRoot")
        if system_root:
            env["SystemRoot"] = system_root
            env["SYSTEMROOT"] = system_root
    try:
        completed = subprocess.run(
            [node_executable, "--help"],
            env=env,
            capture_output=True,
            text=True,
            timeout=5.0,
            check=False,
        )
        help_text = f"{completed.stdout}\n{completed.stderr}"
    except (OSError, subprocess.SubprocessError):
        help_text = ""

    # Fail closed on --permission if probing fails or output is unrecognized.
    if _PERMISSION_FLAG_RE.search(help_text):
        return "--permission"
    if _EXP_PERMISSION_FLAG_RE.search(help_text):
        return "--experimental-permission"
    return "--permission"


def _drain_stream_capped(stream: Any, target: dict[str, Any], key: str, limit: int) -> None:
    """Read a subprocess pipe fully while retaining at most `limit` bytes in memory."""
    chunks: list[bytes] = []
    collected = 0
    truncated = False
    try:
        while True:
            chunk = stream.read(4096)
            if not chunk:
                break
            if collected < limit:
                remaining = limit - collected
                if len(chunk) <= remaining:
                    chunks.append(chunk)
                    collected += len(chunk)
                else:
                    chunks.append(chunk[:remaining])
                    collected = limit
                    truncated = True
            else:
                truncated = True
    finally:
        try:
            stream.close()
        except OSError:
            pass
    target[key] = (b"".join(chunks), truncated)


def _decode_capped(data: bytes, truncated: bool) -> str:
    text = data.decode("utf-8", errors="replace")
    if truncated:
        budget = max(0, MAX_OUTPUT_BYTES - len(_TRUNCATION_MARKER))
        text = text[:budget] + _TRUNCATION_MARKER
    return text[:MAX_OUTPUT_BYTES]


def _terminate_process_tree(proc: subprocess.Popen[bytes], minimal_env: dict[str, str]) -> None:
    """Kill the timed-out Node process and any child processes it spawned."""
    if os.name == "nt":
        taskkill = shutil.which("taskkill", path=minimal_env.get("PATH"))
        if taskkill:
            try:
                subprocess.run(
                    [taskkill, "/T", "/F", "/PID", str(proc.pid)],
                    env=minimal_env,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=5.0,
                    check=False,
                )
            except (OSError, subprocess.SubprocessError):
                pass
    else:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except OSError:
            pass

    if proc.poll() is None:
        try:
            proc.kill()
        except OSError:
            pass
    try:
        proc.wait(timeout=3.0)
    except subprocess.TimeoutExpired:
        pass


def _build_harness_source(test_filename: str, start_marker: str, end_marker: str) -> str:
    """Build an in-process node:test harness that never spawns child processes."""
    return (
        "import { run } from 'node:test';\n"
        "import path from 'node:path';\n"
        "import * as nodeModule from 'node:module';\n"
        "\n"
        "const BLOCKED_MODULES = new Set([\n"
        "  'http', 'https', 'http2', 'net', 'tls', 'dns', 'dns/promises',\n"
        "  'dgram', 'worker_threads', 'cluster', 'child_process',\n"
        "]);\n"
        "\n"
        "const isBlockedSpecifier = (spec) => {\n"
        "  if (typeof spec !== 'string') return false;\n"
        "  const clean = spec.replace(/^node:/, '');\n"
        "  const base = clean.split('/')[0];\n"
        "  return BLOCKED_MODULES.has(clean) || BLOCKED_MODULES.has(base);\n"
        "};\n"
        "\n"
        "const makeDeniedError = (spec) => {\n"
        "  const err = new Error(`Access to '${spec}' is disabled in DryRun sandbox.`);\n"
        "  err.code = 'ERR_ACCESS_DENIED';\n"
        "  return err;\n"
        "};\n"
        "\n"
        "// 1. Lock CJS Module._load\n"
        "const cjsRequire = nodeModule.createRequire(import.meta.url);\n"
        "const Module = cjsRequire('node:module');\n"
        "const origLoad = Module._load;\n"
        "const guardedLoad = function (request, parent, isMain) {\n"
        "  if (isBlockedSpecifier(request)) {\n"
        "    throw makeDeniedError(request);\n"
        "  }\n"
        "  return origLoad.apply(this, arguments);\n"
        "};\n"
        "Object.defineProperty(Module, '_load', {\n"
        "  value: guardedLoad,\n"
        "  writable: false,\n"
        "  configurable: false,\n"
        "});\n"
        "\n"
        "// 2. Lock ESM static & dynamic import() (Node 22.15+ / Node 24)\n"
        "if (typeof nodeModule.registerHooks === 'function') {\n"
        "  nodeModule.registerHooks({\n"
        "    resolve(specifier, context, nextResolve) {\n"
        "      if (isBlockedSpecifier(specifier)) {\n"
        "        throw makeDeniedError(specifier);\n"
        "      }\n"
        "      return nextResolve(specifier, context);\n"
        "    },\n"
        "  });\n"
        "}\n"
        "\n"
        "// 3. Lock Node 24 process.getBuiltinModule() bypass\n"
        "if (typeof process.getBuiltinModule === 'function') {\n"
        "  const origGetBuiltin = process.getBuiltinModule.bind(process);\n"
        "  Object.defineProperty(process, 'getBuiltinModule', {\n"
        "    value(id) {\n"
        "      if (isBlockedSpecifier(id)) {\n"
        "        throw makeDeniedError(id);\n"
        "      }\n"
        "      return origGetBuiltin(id);\n"
        "    },\n"
        "    writable: false,\n"
        "    configurable: false,\n"
        "  });\n"
        "}\n"
        "\n"
        "// 4. Remove and freeze global network APIs\n"
        "for (const key of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']) {\n"
        "  try {\n"
        "    Object.defineProperty(globalThis, key, {\n"
        "      value: undefined,\n"
        "      writable: false,\n"
        "      configurable: false,\n"
        "      enumerable: false,\n"
        "    });\n"
        "  } catch {\n"
        "    // ignore non-configurable globals\n"
        "  }\n"
        "}\n"
        "\n"
        "const MAX_STDERR = 16384;\n"
        "const MAX_NAME = 300;\n"
        "const MAX_MESSAGE = 2000;\n"
        f"const START_MARKER = {json.dumps(start_marker)};\n"
        f"const END_MARKER = {json.dumps(end_marker)};\n"
        f"const testFile = path.resolve({json.dumps(test_filename)});\n"
        "const testBasename = path.basename(testFile);\n"
        "const stringify = JSON.stringify;\n"
        "const writeStdout = process.stdout.write.bind(process.stdout);\n"
        "const cases = [];\n"
        "let stderrBuf = '';\n"
        "let stderrTruncated = false;\n"
        "let hasFailed = false;\n"
        "// Run strictly in-process (isolation: 'none') so --permission never needs --allow-child-process.\n"
        "const stream = run({\n"
        "  files: [testFile],\n"
        "  concurrency: 1,\n"
        "  isolation: 'none',\n"
        "});\n"
        "for await (const event of stream) {\n"
        "  if (event.type === 'test:stderr' && event.data && typeof event.data.message === 'string') {\n"
        "    if (stderrBuf.length < MAX_STDERR) {\n"
        "      const remaining = MAX_STDERR - stderrBuf.length;\n"
        "      if (event.data.message.length <= remaining) {\n"
        "        stderrBuf += event.data.message;\n"
        "      } else {\n"
        "        stderrBuf += event.data.message.slice(0, remaining);\n"
        "        stderrTruncated = true;\n"
        "      }\n"
        "    } else {\n"
        "      stderrTruncated = true;\n"
        "    }\n"
        "    continue;\n"
        "  }\n"
        "  if (event.type === 'test:pass' || event.type === 'test:fail') {\n"
        "    const data = event.data ?? {};\n"
        "    if (data.skip || data.todo) continue;\n"
        "    const details = data.details ?? {};\n"
        "    let message = null;\n"
        "    if (event.type === 'test:fail') {\n"
        "      hasFailed = true;\n"
        "      if (details.error) {\n"
        "        const errCode = details.error.code || details.error.cause?.code;\n"
        "        const raw = details.error.message ?? String(details.error);\n"
        "        const rawText = String(raw);\n"
        "        const formatted =\n"
        "          errCode === 'ERR_ACCESS_DENIED' && !rawText.includes('ERR_ACCESS_DENIED')\n"
        "            ? `ERR_ACCESS_DENIED: ${rawText}`\n"
        "            : rawText;\n"
        "        message = formatted.slice(0, MAX_MESSAGE);\n"
        "      }\n"
        "    }\n"
        "    const rawName = String(data.name ?? 'unnamed test');\n"
        "    const safeName = rawName === testFile ? testBasename : rawName;\n"
        "    cases.push({\n"
        "      name: safeName.slice(0, MAX_NAME),\n"
        "      passed: event.type === 'test:pass',\n"
        "      message,\n"
        "    });\n"
        "  }\n"
        "}\n"
        "writeStdout(START_MARKER + stringify({ cases, stderr: stderrBuf, stderr_truncated: stderrTruncated }) + END_MARKER + '\\n');\n"
        "if (hasFailed) {\n"
        "  process.exitCode = 1;\n"
        "}\n"
    )


def _extract_report(
    stdout_text: str, start_marker: str, end_marker: str
) -> tuple[list[TestCaseResult], str]:
    start_idx = stdout_text.rfind(start_marker)
    if start_idx == -1:
        return [], ""
    payload_start = start_idx + len(start_marker)
    end_idx = stdout_text.find(end_marker, payload_start)
    if end_idx == -1:
        return [], ""
    raw_json = stdout_text[payload_start:end_idx]
    try:
        parsed = json.loads(raw_json)
    except json.JSONDecodeError:
        return [], ""
    if not isinstance(parsed, dict):
        return [], ""
    raw_cases = parsed.get("cases")
    if not isinstance(raw_cases, list):
        return [], ""

    cases: list[TestCaseResult] = []
    for item in raw_cases:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name", "unnamed test"))[:300] or "unnamed test"
        passed = bool(item.get("passed", False))
        raw_message = item.get("message")
        message = (
            str(raw_message)[:_MAX_MESSAGE_LENGTH]
            if isinstance(raw_message, str) and raw_message
            else None
        )
        cases.append(TestCaseResult(name=name, passed=passed, message=message))

    raw_stderr = parsed.get("stderr")
    stderr_str = raw_stderr if isinstance(raw_stderr, str) else ""
    stderr_truncated = bool(parsed.get("stderr_truncated", False))
    if stderr_str:
        stderr_str = _decode_capped(stderr_str.encode("utf-8", errors="replace"), stderr_truncated)
    return cases, stderr_str


def run_node_tests(
    *,
    code_submitted: str,
    test_code: str,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
) -> TestRunResult:
    """Execute user-submitted Node.js + node:sqlite code inside an isolated temp directory."""
    if timeout_seconds <= 0:
        raise ValueError("timeout_seconds must be positive.")

    node_executable = shutil.which("node")
    if not node_executable:
        raise RuntimeError("Node.js runtime executable ('node') was not found on PATH.")

    nonce = secrets.token_hex(16)
    start_marker = f"__DRYRUN_REPORT_{nonce}__:"
    end_marker = f":__END_{nonce}__"

    start_ns = time.perf_counter_ns()
    with tempfile.TemporaryDirectory(prefix="dryrun_exec_") as tmp_dir:
        tmp_path = Path(tmp_dir).resolve()
        resolved_tmp_dir = str(tmp_path)
        solution_path = tmp_path / "solution.js"
        test_filename = "task.test.js"
        test_path = tmp_path / test_filename
        harness_filename = f"_dryrun_harness_{nonce}.mjs"
        harness_path = tmp_path / harness_filename

        solution_path.write_text(code_submitted, encoding="utf-8")
        test_path.write_text(test_code, encoding="utf-8")
        harness_path.write_text(
            _build_harness_source(test_filename, start_marker, end_marker),
            encoding="utf-8",
        )

        minimal_env = _build_minimal_env(node_executable, resolved_tmp_dir)
        permission_flag = _detect_node_sandbox_flags(node_executable)
        cmd = [
            node_executable,
            permission_flag,
            f"--allow-fs-read={resolved_tmp_dir}",
            "--max-old-space-size=192",
            "--disallow-code-generation-from-strings",
            harness_filename,
        ]

        popen_kwargs: dict[str, Any] = {
            "cwd": resolved_tmp_dir,
            "env": minimal_env,
            "stdout": subprocess.PIPE,
            "stderr": subprocess.PIPE,
            "stdin": subprocess.DEVNULL,
        }
        if os.name == "nt":
            popen_kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            popen_kwargs["start_new_session"] = True

        proc = subprocess.Popen(cmd, **popen_kwargs)
        buffers: dict[str, Any] = {
            "stdout": (b"", False),
            "stderr": (b"", False),
        }
        stdout_thread = threading.Thread(
            target=_drain_stream_capped,
            args=(proc.stdout, buffers, "stdout", MAX_STDOUT_BYTES),
            daemon=True,
        )
        stderr_thread = threading.Thread(
            target=_drain_stream_capped,
            args=(proc.stderr, buffers, "stderr", MAX_OUTPUT_BYTES),
            daemon=True,
        )
        stdout_thread.start()
        stderr_thread.start()

        timed_out = False
        return_code: int | None = None
        try:
            return_code = proc.wait(timeout=timeout_seconds)
        except subprocess.TimeoutExpired:
            timed_out = True
            _terminate_process_tree(proc, minimal_env)
            return_code = proc.poll()
        finally:
            stdout_thread.join(timeout=2.0)
            stderr_thread.join(timeout=2.0)

        duration_ms = max(0, int((time.perf_counter_ns() - start_ns) / 1_000_000))
        raw_stdout, stdout_truncated = buffers["stdout"]
        stdout_text = raw_stdout.decode("utf-8", errors="replace")
        if stdout_truncated:
            stdout_text += _STDOUT_TRUNCATION_MARKER
        stderr_text = _decode_capped(*buffers["stderr"]).strip()

        if timed_out:
            excerpt = f"Execution timed out after {timeout_seconds:.1f}s and was terminated."
            if stderr_text:
                excerpt = f"{excerpt}\n{stderr_text}"[:MAX_OUTPUT_BYTES]
            return TestRunResult(
                tests_passed=False,
                passed_count=0,
                failed_count=1,
                timed_out=True,
                duration_ms=duration_ms,
                test_cases=[
                    TestCaseResult(
                        name="execution-timeout",
                        passed=False,
                        message=f"Execution exceeded the {timeout_seconds:.1f}s limit.",
                    )
                ],
                stderr_excerpt=excerpt,
            )

        test_cases, reported_stderr = _extract_report(stdout_text, start_marker, end_marker)
        combined_stderr = "\n".join(
            part for part in (reported_stderr.strip(), stderr_text) if part
        )
        if len(combined_stderr.encode("utf-8")) > MAX_OUTPUT_BYTES:
            combined_stderr = _decode_capped(combined_stderr.encode("utf-8"), True)
        passed_count = sum(1 for case in test_cases if case.passed)
        failed_count = sum(1 for case in test_cases if not case.passed)

        if not test_cases:
            failure_msg = (
                combined_stderr[:_MAX_MESSAGE_LENGTH]
                if combined_stderr
                else "Test harness exited without producing test results."
            )
            return TestRunResult(
                tests_passed=False,
                passed_count=0,
                failed_count=1,
                timed_out=False,
                duration_ms=duration_ms,
                test_cases=[
                    TestCaseResult(
                        name="module-execution",
                        passed=False,
                        message=failure_msg,
                    )
                ],
                stderr_excerpt=combined_stderr or None,
            )

        tests_passed = return_code == 0 and passed_count > 0 and failed_count == 0
        return TestRunResult(
            tests_passed=tests_passed,
            passed_count=passed_count,
            failed_count=failed_count,
            timed_out=False,
            duration_ms=duration_ms,
            test_cases=test_cases,
            stderr_excerpt=combined_stderr or None,
        )

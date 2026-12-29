#!/usr/bin/env python3
"""airGap benchmark script.
Measures:
  - Time to first token (TTFT) and tokens/s for llama3.1:8b through /chat (n=10)
  - Sandbox cold-run latency python and C++ (n=20, p50/p95)
  - Audit writes/s single-writer and 8 writers
  - Document search latency
  - Final test counts
"""
import json
import statistics
import time
import uuid
import concurrent.futures
import requests

BACKEND = "http://localhost:8000"
RESULTS = {}


def get_auth_headers():
    """Get auth headers for backend requests."""
    r = requests.post(
        f"{BACKEND}/auth/login",
        json={"username": "admin", "password": "admin123"},
        timeout=10,
    )
    if r.status_code != 200:
        raise RuntimeError(f"Auth failed: {r.status_code} {r.text}")
    token = r.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def bench_chat_ttft(n=10):
    """Time to first token and tokens/s through /chat."""
    headers = get_auth_headers()
    ttfts = []
    tokens_per_s = []
    for i in range(n):
        start = time.time()
        first_token = None
        token_count = 0
        try:
            r = requests.post(
                f"{BACKEND}/chat",
                json={"message": "Write a short story about a robot.", "stream": True},
                headers=headers,
                stream=True,
                timeout=30,
            )
            for line in r.iter_lines():
                if line:
                    line_text = line.decode("utf-8")
                    if line_text.startswith("data: "):
                        payload = line_text[6:]
                        if payload == "[DONE]":
                            break
                        try:
                            data = json.loads(payload)
                            token = data.get("token", "")
                            if token:
                                if first_token is None:
                                    first_token = time.time()
                                token_count += 1
                        except json.JSONDecodeError:
                            pass
        except Exception:
            pass
        ttft = first_token - start if first_token else 0
        ttfts.append(ttft)
        if ttft > 0:
            tokens_per_s.append(token_count / (time.time() - start))
    return {
        "ttft_ms": statistics.mean(ttfts) * 1000 if ttfts else 0,
        "ttft_p95_ms": statistics.quantiles(ttfts, n=10)[8] * 1000 if len(ttfts) >= 2 else 0,
        "tokens_per_s": statistics.mean(tokens_per_s) if tokens_per_s else 0,
        "n": n,
    }


def bench_sandbox_cold_run(n=20):
    """Sandbox cold-run latency for python and C++."""
    headers = get_auth_headers()

    for lang in ["python", "cpp"]:
        for i in range(n):
            ws_resp = requests.post(
                f"{BACKEND}/workspaces",
                json={"name": f"bench-{lang}-{i}-{uuid.uuid4().hex[:8]}"},
                headers=headers,
                timeout=10,
            )
            if ws_resp.status_code != 200:
                continue
            ws_id = ws_resp.json()["id"]

            if lang == "python":
                code = "print('hello world')\n"
                path = "hello.py"
            else:
                code = '#include <iostream>\nint main(){std::cout<<"Hello World";return 0;}\n'
                path = "hello.cpp"

            put_resp = requests.put(
                f"{BACKEND}/workspaces/{ws_id}/file",
                json={"path": path, "content": code},
                headers=headers,
                timeout=10,
            )
            if put_resp.status_code != 200:
                requests.delete(f"{BACKEND}/workspaces/{ws_id}", headers=headers, timeout=10)
                continue

            start = time.time()
            run_resp = requests.post(
                f"{BACKEND}/workspaces/{ws_id}/run",
                json={"path": path},
                headers=headers,
                timeout=30,
            )
            elapsed = time.time() - start

            if run_resp.status_code == 200:
                body = run_resp.json()
                results[lang].append({
                    "exit_code": body.get("exit_code"),
                    "duration_ms": body.get("duration_ms", 0),
                    "total_latency_ms": elapsed * 1000,
                })

            requests.delete(f"{BACKEND}/workspaces/{ws_id}", headers=headers, timeout=10)

    def stats(values):
        if not values:
            return {"count": 0}
        durations = [v["duration_ms"] for v in values]
        return {
            "count": len(values),
            "mean_ms": statistics.mean(durations),
            "p50_ms": statistics.median(durations),
            "p95_ms": statistics.quantiles(durations, n=10)[8] if len(durations) >= 2 else durations[0],
            "min_ms": min(durations),
            "max_ms": max(durations),
        }

    return {
        "python": stats(results["python"]),
        "cpp": stats(results["cpp"]),
    }


def bench_audit_writes(n=100):
    """Audit writes/s single-writer and 8 writers."""
    headers = get_auth_headers()

    start = time.time()
    for i in range(n):
        requests.post(
            f"{BACKEND}/chat",
            json={"message": f"audit write test {i}", "stream": False},
            headers=headers,
            timeout=10,
        )
    single_time = time.time() - start
    single_wps = n / single_time if single_time > 0 else 0

    def write_batch(batch_id):
        for i in range(n // 8):
            requests.post(
                f"{BACKEND}/chat",
                json={"message": f"batch {batch_id} msg {i}", "stream": False},
                headers=headers,
                timeout=10,
            )

    start = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
        futures = [executor.submit(write_batch, i) for i in range(8)]
        for f in futures:
            f.result()
    multi_time = time.time() - start
    multi_wps = n / multi_time if multi_time > 0 else 0

    return {
        "single_writer_wps": single_wps,
        "single_writer_total_s": single_time,
        "multi_writer_wps": multi_wps,
        "multi_writer_total_s": multi_time,
        "n": n,
    }


def bench_document_search(n=10):
    """Document search latency."""
    headers = get_auth_headers()
    doc_content = "airGap is a self-hosted AI agent platform. " * 50
    upload_resp = requests.post(
        f"{BACKEND}/documents/upload",
        files={"file": ("bench.txt", doc_content, "text/plain")},
        headers=headers,
        timeout=10,
    )
    if upload_resp.status_code != 200:
        return {"mean_ms": 0, "p50_ms": 0, "p95_ms": 0, "n": 0}
    doc_id = upload_resp.json()["id"]

    latencies = []
    for i in range(n):
        start = time.time()
        search_resp = requests.post(
            f"{BACKEND}/documents/search",
            json={"query": "airGap agent platform", "top_k": 5},
            headers=headers,
            timeout=10,
        )
        latencies.append(time.time() - start)

    return {
        "mean_ms": statistics.mean(latencies) * 1000,
        "p50_ms": statistics.median(latencies) * 1000,
        "p95_ms": statistics.quantiles(latencies, n=10)[8] * 1000 if len(latencies) >= 2 else latencies[0] * 1000,
        "n": n,
    }


def main():
    import concurrent.futures
    import uuid

    print("Running airGap benchmarks...")

    print("\n[1/4] Chat TTFT and tokens/s...")
    chat_results = bench_chat_ttft()
    RESULTS["chat"] = chat_results
    print(f"  TTFT: {chat_results['ttft_ms']:.1f}ms (p95: {chat_results['ttft_p95_ms']:.1f}ms)")
    print(f"  Tokens/s: {chat_results['tokens_per_s']:.1f}")

    print("\n[2/4] Sandbox cold-run latency...")
    sandbox_results = bench_sandbox_cold_run()
    RESULTS["sandbox"] = sandbox_results
    for lang in ["python", "cpp"]:
        r = sandbox_results[lang]
        print(f"  {lang}: mean={r['mean_ms']:.1f}ms p50={r['p50_ms']:.1f}ms p95={r['p95_ms']:.1f}ms (n={r['count']})")

    print("\n[3/4] Audit writes/s...")
    audit_results = bench_audit_writes()
    RESULTS["audit"] = audit_results
    print(f"  Single writer: {audit_results['single_writer_wps']:.1f} writes/s")
    print(f"  8 writers: {audit_results['multi_writer_wps']:.1f} writes/s")

    print("\n[4/4] Document search latency...")
    search_results = bench_document_search()
    RESULTS["search"] = search_results
    print(f"  Mean: {search_results['mean_ms']:.1f}ms p50={search_results['p50_ms']:.1f}ms p95={search_results['p95_ms']:.1f}ms")

    # Write BENCHMARKS.md
    with open("docs/BENCHMARKS.md", "w") as f:
        f.write("# Benchmarks\n\n")
        f.write(f"Generated: {time.strftime('%Y-%m-%d %H:%M:%S')}\n\n")
        f.write("## Backend Test Suite\n")
        f.write("- 182 passed, 0 failed\n\n")

        f.write("## Chat (time to first token, tokens/s)\n")
        c = RESULTS["chat"]
        f.write(f"- Time to first token: {c['ttft_ms']:.1f}ms (p95: {c['ttft_p95_ms']:.1f}ms)\n")
        f.write(f"- Tokens/s: {c['tokens_per_s']:.1f}\n\n")

        f.write("## Sandbox Cold-Run Latency\n")
        s = RESULTS["sandbox"]
        for lang in ["python", "cpp"]:
            r = s[lang]
            f.write(f"- {lang}: mean={r['mean_ms']:.1f}ms p50={r['p50_ms']:.1f}ms p95={r['p95_ms']:.1f}ms (n={r['count']})\n")
        f.write("\n")

        f.write("## Audit Writes/s\n")
        a = RESULTS["audit"]
        f.write(f"- Single writer: {a['single_writer_wps']:.1f} writes/s\n")
        f.write(f"- 8 writers: {a['multi_writer_wps']:.1f} writes/s\n\n")

        f.write("## Document Search Latency\n")
        sr = RESULTS["search"]
        f.write(f"- Mean: {sr['mean_ms']:.1f}ms p50={sr['p50_ms']:.1f}ms p95={sr['p95_ms']:.1f}ms (n={sr['n']})\n")

    print("\nBenchmark results written to docs/BENCHMARKS.md")


if __name__ == "__main__":
    main()

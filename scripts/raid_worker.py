"""Persistent raid extraction worker.

The Electron scheduler starts several of these processes. Each reads one JSON job
per stdin line and answers with JSON lines on stdout. UnityPy is single-threaded
Python, so separate processes are what let scene extraction use more CPU cores.
"""
import ctypes
import ctypes.wintypes as wintypes
import gc
import json
import os
import sys
import threading
import time
import traceback
from pathlib import Path

import raid_scene_export as export

_lock = threading.Lock()


class _MemoryCounters(ctypes.Structure):
    _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]


def memory():
    try:
        counters = _MemoryCounters()
        counters.cb = ctypes.sizeof(counters)
        kernel = ctypes.windll.kernel32
        kernel.K32GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD]
        kernel.K32GetProcessMemoryInfo(ctypes.c_void_p(-1), ctypes.byref(counters), counters.cb)
        return {"rss": counters.WorkingSetSize, "peak": counters.PeakWorkingSetSize}
    except Exception:
        return {"rss": 0, "peak": 0}


def emit(message):
    line = json.dumps(message, separators=(",", ":"))
    with _lock:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def _heartbeat():
    while True:
        time.sleep(1)
        emit({"type": "heartbeat", **memory()})


def _run(job):
    kind = job["type"]
    output = Path(job["output"]).resolve()
    output.mkdir(parents=True, exist_ok=True)
    if kind == "plan":
        definition = export.map_definition(job["request"])
        reused, pending = export.plan_map(job["request"], output, definition)
        return {"definition": definition, "reused": reused, "pending": pending}
    if kind == "scene":
        scene = job["scene"]

        def progress(processed, total, unique_meshes, materials):
            emit({"type": "progress", "id": job["id"], "processed": processed, "total": total})

        result = export.extract_scene(scene, output, progress=progress, metadata=job.get("metadata", True))
        return {"result": result, "failure": export.scene_failure(scene, result)}
    if kind == "metadata":
        scene = job["scene"]
        sidecar = output / f"scene-{scene['index']}-objects.json"
        export.export_object_metadata(scene["index"], scene["name"], scene["source"], scene["path"], sidecar)
        return {"metadata": str(sidecar)}
    if kind == "finalize":
        manifest = export.finalize_map(job["definition"], job["results"], job["failed"], output)
        return {"manifest": str(output / "manifest.json"), "complete": manifest["complete"]}
    raise ValueError(f"Unknown raid worker job: {kind}")


def serve():
    threading.Thread(target=_heartbeat, daemon=True).start()
    emit({"type": "ready", "pid": os.getpid(), **memory()})
    for line in sys.stdin:
        if not line.strip():
            continue
        job = json.loads(line)
        if job.get("type") == "exit":
            break
        started = time.perf_counter()
        hits, misses = export.CACHE_STATS["hits"], export.CACHE_STATS["misses"]
        before = memory()
        try:
            payload = _run(job)
            reply = {"type": "done", "id": job["id"], "ok": True, **payload}
        except Exception as error:
            reply = {"type": "done", "id": job["id"], "ok": False, "error": str(error) or type(error).__name__,
                     "trace": traceback.format_exc()[-2000:]}
        gc.collect()
        after = memory()
        reply.update({"seconds": round(time.perf_counter() - started, 3), "startRss": before["rss"],
                      "rss": after["rss"], "peak": after["peak"],
                      "cacheHits": export.CACHE_STATS["hits"] - hits, "cacheMisses": export.CACHE_STATS["misses"] - misses})
        emit(reply)

"""Parquet output that only appears once it is complete."""
from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq


@contextmanager
def parquet_writer(out: str | Path, schema: pa.Schema) -> Iterator[pq.ParquetWriter]:
    """Write to `out`.tmp and rename on success: a crash never leaves a short file that still reads as valid,
    and writing over the input file cannot truncate it while it is being read."""
    tmp = Path(f"{out}.tmp")
    try:
        with pq.ParquetWriter(tmp, schema) as writer:
            yield writer
        os.replace(tmp, out)
    finally:
        tmp.unlink(missing_ok=True)

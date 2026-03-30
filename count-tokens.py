#!/usr/bin/env python3
"""Count exact Claude tokens for key project files.
Requires: pip install anthropic
Uses the free count_tokens endpoint (no message credits consumed).
Set ANTHROPIC_API_KEY env var before running.
"""
import sys

from anthropic import Anthropic
from dotenv import load_dotenv
from pathlib import Path

base = Path(__file__).parent
load_dotenv(base / ".env")
load_dotenv(Path.home() / ".env")

client = Anthropic()



files = sys.argv[1:] if len(sys.argv) > 1 else exit("Usage: count-tokens.py [file1 file2 ...]")

print(f"{'File':<28} {'Chars':>8} {'Tokens':>8} {'c/t':>6}")
print("-" * 54)

for name in files:
    p = base / name
    if not p.exists():
        print(f"{name:<28} NOT FOUND")
        continue
    text = p.read_text(encoding='utf-8')
    r = client.messages.count_tokens(
        model="claude-sonnet-4-6",
        messages=[{"role": "user", "content": text}]
    )
    print(f"{name:<28} {len(text):>8,} {r.input_tokens:>8,} {len(text)/r.input_tokens:>6.2f}")

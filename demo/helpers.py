#!/usr/bin/env python3
"""Helper formatters for demo-e2e.sh — avoids bash quoting hell"""
import json, re, sys

def strip_think(text):
    """Remove <think>...</think> from qwen3.5 output, keep answer after"""
    if '</think>' in text:
        return text.split('</think>', 1)[1].strip()
    return re.sub(r'<think>', '', text).strip()

def cmd_format_llm():
    """Format direct Ollama response"""
    d = json.load(sys.stdin)
    t = d.get('message', {}).get('content', '...')
    original = t
    t = strip_think(t)
    # If stripping removed everything, show truncated original (without XML tags)
    if not t and original:
        t = re.sub(r'</?think>', '', original).strip()[:500]
    print(t if t else '(модель генерирует ответ...)')

def cmd_format_chat():
    """Format /api/chat response"""
    d = json.load(sys.stdin)
    t = d.get('response', 'Ожидание...')
    t = strip_think(t)
    if not t: t = '(ответ генерируется...)'
    for l in t.split('\n')[:25]:
        print(f'  {l}')

def cmd_format_neo4j_blast():
    """Format Neo4j blast radius as table"""
    d = json.load(sys.stdin)
    rows = d['results'][0]['data']
    print('  Сервис              │ Воздействие')
    print('  ────────────────────┼──────────────────')
    for r in rows:
        print(f'  {r["row"][0]:<20}│ {r["row"][1]}')

def cmd_format_neo4j_rca():
    """Format Neo4j RCA chain as structured output"""
    d = json.load(sys.stdin)
    r = d['results'][0]['data'][0]['row']
    print(f'  ┌ Affected:    {r[0]}')
    print(f'  ├ Root Cause:  {r[1]}')
    print(f'  ├ Confidence:  {r[2]}')
    print(f'  ├ Fix:         {r[3]}')
    print(f'  └ TTR:         {r[4]}s')

def cmd_format_ch_table():
    """Format ClickHouse JSON response as table"""
    d = json.load(sys.stdin)
    rows = d.get('data', d if isinstance(d, list) else [])
    if not rows:
        print('  (нет данных)')
        return
    cols = list(rows[0].keys()) if rows else []
    # Print header
    hdr = ' │ '.join(f'{c:<16}' for c in cols[:5])
    print(f'  {hdr}')
    print('  ' + '─' * min(len(hdr) + 2, 60))
    for r in rows[:8]:
        vals = ' │ '.join(f'{str(r.get(c,"")):<16}' for c in cols[:5])
        print(f'  {vals}')

if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'help'
    try:
        {'llm': cmd_format_llm,
         'chat': cmd_format_chat,
         'blast': cmd_format_neo4j_blast,
         'rca': cmd_format_neo4j_rca,
         'table': cmd_format_ch_table,
        }[cmd]()
    except Exception as e:
        print(f'  (ошибка форматирования: {e})', file=sys.stderr)
        # Fallback: print raw stdin
        sys.stdin.seek(0) if hasattr(sys.stdin, 'seek') else None

#!/usr/bin/env python3
"""e2e driver for dshportal APK on redroid (adb) and phone (ssh).

Supports: uiautomator dump XML parsing, find by testID/resource-id/text/content-desc,
tap, input text, swipe, screencap, wait, assert text present/gone.

Usage:
  driver.py <device> <action> [args...]

Devices:
  redroid  - adb -s 127.0.0.1:5555
  phone    - ssh -o BatchMode=yes root@oneplus-pjz110

Actions:
  dump [path]                 - dump uiautomator XML to local file (default /tmp/view.xml)
  find --testid <id>          - print bounds/center of first match (exit 2 = not found)
  find --text <text>          - first node whose text contains text
  tap --testid <id>           - tap center
  tap --text <text>           - tap center
  tap --xy <x> <y>            - tap coordinates
  text --testid <id> --value <v>   - tap field then input text (value URL-encoded for spaces)
  text --text <text> --value <v>   - same by text match
  swipe --x1 <x> --y1 <y> --x2 <x> --y2 <y> [duration]
  cap [path]                  - screencap to local file
  wait --text <text> [--timeout ms] [--until absent]
  wait --testid <id> [--timeout ms] [--until absent]
  assert --text <text> [--absent] [--timeout ms]
  assert --testid <id> [--absent] [--timeout ms]
  sleep <ms>
  dumpsys services [grep]
  dumpsys power
  ss -tlnp
  screencap <path> (alias cap)
  input keyevent <KEY>        - e.g. HOME
"""
import argparse
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

DEVICES = {
    'redroid': {'kind': 'adb', 'serial': '127.0.0.1:5555'},
    'phone': {'kind': 'ssh', 'host': 'root@oneplus-pjz110'},
}

def device_kind(name):
    return DEVICES[name]['kind']

def dev_cmd(device, *args, capture=True, input_bytes=None):
    """Run a command on the device, returning (stdout: str or bytes, rc)."""
    spec = DEVICES[device]
    if spec['kind'] == 'adb':
        serial = spec['serial']
        cmd = ['adb', '-s', serial] + list(args)
    else:
        host = spec['host']
        cmd = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', host] + list(args)
    input_text = None
    if input_bytes is not None:
        if capture:
            input_bytes = input_bytes  # ssh: bytes pass through subprocess
        # for ssh, input via stdin works with bytes
    proc = subprocess.run(
        cmd,
        capture_output=capture,
        text=(capture and input_bytes is None),
        input=(input_bytes if isinstance(input_bytes, str) else None),
        timeout=60,
    )
    if capture:
        return proc.stdout, proc.returncode
    return proc.stdout, proc.returncode

def dev_text(device, *args, timeout=30):
    spec = DEVICES[device]
    if spec['kind'] == 'adb':
        cmd = ['adb', '-s', spec['serial'], 'shell'] + list(args)
    else:
        cmd = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', spec['host']] + list(args)
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    return proc.stdout, proc.returncode

def dev_exec_out_bytes(device, *args):
    """Capture binary output (e.g. screencap)."""
    spec = DEVICES[device]
    if spec['kind'] == 'adb':
        cmd = ['adb', '-s', spec['serial'], 'exec-out'] + list(args)
    else:
        cmd = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', spec['host']] + list(args)
    proc = subprocess.run(cmd, capture_output=True, timeout=60)
    return proc.stdout, proc.returncode

def testid_attr(node):
    rid = node.get('resource-id') or ''
    if 'testID(' in rid:
        m = re.search(r'testID\(([^)]+)\)', rid)
        if m:
            return m.group(1)
    # plain resource-id like com.wintersold1er.dshportal:id/xyz
    m = re.search(r':(id|testID)/(.+)$', rid)
    if m:
        return m.group(2)
    return None

def parse_bounds(bounds):
    # "[x1,y1][x2,y2]"
    m = re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', bounds or '')
    if not m:
        return None
    x1, y1, x2, y2 = map(int, m.groups())
    return (x1, y1, x2, y2)

def center(bounds):
    b = parse_bounds(bounds)
    if not b:
        return None
    return ((b[0] + b[2]) // 2, (b[1] + b[3]) // 2)

def iter_nodes(xml_path):
    tree = ET.parse(xml_path)
    root = tree.getroot()
    yield from root.iter('node')

def find_node(nodes, kind, value):
    for node in nodes:
        rid = node.get('resource-id') or ''
        text = node.get('text') or ''
        desc = node.get('content-desc') or ''
        if kind == 'testid':
            if testid_attr(node) == value:
                return node
            if rid.endswith(':' + value) or rid == value:
                return node
        elif kind == 'text':
            if value in text or (desc and value in desc):
                return node
        elif kind == 'desc':
            if value in desc:
                return node
        elif kind == 'class':
            if node.get('class', '').endswith('.' + value) or node.get('class') == value:
                return node
    return None

def cmd_dump(device, args):
    path = args.path or '/tmp/view.xml'
    out, rc = dev_text(device, 'uiautomator', 'dump', '/sdcard/view.xml', timeout=60)
    xml = None
    # uiautomator dump prints "UI hierchary dumped to: ..." then we read
    xml_out, _ = dev_text(device, 'cat', '/sdcard/view.xml', timeout=30)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(xml_out)
    print(xml_out[:200] if xml_out else '(empty)', file=sys.stderr)
    return 0

def cmd_find(device, args):
    xml = args.xml or '/tmp/view.xml'
    cmd_dump(device, args)
    nodes = list(iter_nodes(xml))
    node = find_node(nodes, args.find_kind, args.find_value)
    if node is None:
        return 2
    b = node.get('bounds') or ''
    c = center(b)
    print(f'resource-id={node.get("resource-id") or ""}')
    print(f'text={node.get("text") or ""}')
    print(f'content-desc={node.get("content-desc") or ""}')
    print(f'bounds={b}')
    if c:
        print(f'center={c[0]},{c[1]}')
    return 0

def node_xy(device, args):
    if args.xy:
        return int(args.xy[0]), int(args.xy[1])
    xml = args.xml or '/tmp/view.xml'
    cmd_dump(device, args)
    nodes = list(iter_nodes(xml))
    node = find_node(nodes, args.find_kind, args.find_value)
    if node is None:
        raise SystemExit(2)
    c = center(node.get('bounds') or '')
    if not c:
        raise SystemExit(2)
    return c

def cmd_tap(device, args):
    x, y = node_xy(device, args)
    out, rc = dev_text(device, 'input', 'tap', str(x), str(y))
    print(f'tap {x},{y} rc={rc} out={out!r}')
    return 0

def url_escape_text(s):
    return s.replace(' ', '%s').replace('%', '%25')

def cmd_text(device, args):
    x, y = node_xy(device, args)
    dev_text(device, 'input', 'tap', str(x), str(y))
    time.sleep(0.4)
    val = args.value or ''
    if device == 'phone':
        # phone: pass value safely
        out, rc = dev_text(device, 'input', 'text', url_escape_text(val), timeout=20)
    else:
        out, rc = dev_text(device, 'input', 'text', url_escape_text(val))
    print(f'input text rc={rc} out={out!r}')
    return 0

def cmd_swipe(device, args):
    dur = args.duration or '300'
    out, rc = dev_text(device, 'input', 'swipe', str(args.x1), str(args.y1), str(args.x2), str(args.y2), str(dur))
    print(f'swipe rc={rc} out={out!r}')
    return 0

def cmd_cap(device, args):
    path = args.path or '/tmp/cap.png'
    data, rc = dev_exec_out_bytes(device, 'screencap', '-p')
    if not data:
        # fallback via cat
        out, _ = dev_text(device, 'screencap', '-p', '/sdcard/cap.png')
        out2, _ = dev_text(device, 'cat', '/sdcard/cap.png')
        data = out2.encode('latin1')
    with open(path, 'wb') as f:
        f.write(data)
    print(f'cap saved {path} ({len(data)} bytes) rc={rc}')
    return 0

def cmd_wait(device, args):
    timeout = args.timeout or 10000
    deadline = time.time() + timeout / 1000.0
    absent = args.until == 'absent'
    while time.time() < deadline:
        cmd_dump(device, args)
        nodes = list(iter_nodes(args.xml or '/tmp/view.xml'))
        node = find_node(nodes, args.find_kind, args.find_value)
        present = node is not None
        if absent and not present:
            return 0
        if not absent and present:
            return 0
        time.sleep(0.5)
    return 1

def cmd_assert(device, args):
    rc = cmd_wait(device, args)
    if rc == 0:
        print('ASSERT OK')
    else:
        print('ASSERT FAILED')
    return rc

def cmd_sleep(device, args):
    time.sleep(args.ms / 1000.0)
    return 0

def cmd_dumpsys_services(device, args):
    out, rc = dev_text(device, 'dumpsys', 'activity', 'services', timeout=30)
    if args.grep:
        lines = [ln for ln in out.splitlines() if re.search(args.grep, ln, re.IGNORECASE)]
        print('\n'.join(lines))
        return 0 if lines else 1
    print(out)
    return 0

def cmd_dumpsys_power(device, args):
    out, rc = dev_text(device, 'dumpsys', 'power', timeout=30)
    print(out)
    return 0

def cmd_ss(device, args):
    out, rc = dev_text(device, 'ss', '-tlnp', timeout=20)
    print(out)
    return 0

def cmd_keyevent(device, args):
    out, rc = dev_text(device, 'input', 'keyevent', args.key)
    print(f'keyevent rc={rc} out={out!r}')
    return 0

def main():
    parser = argparse.ArgumentParser(description='dshportal e2e driver')
    parser.add_argument('device', choices=list(DEVICES))
    parser.add_argument('action')
    parser.add_argument('--testid')
    parser.add_argument('--text')
    parser.add_argument('--desc')
    parser.add_argument('--xy', nargs=2)
    parser.add_argument('--x1', type=int); parser.add_argument('--y1', type=int)
    parser.add_argument('--x2', type=int); parser.add_argument('--y2', type=int)
    parser.add_argument('--duration')
    parser.add_argument('--value')
    parser.add_argument('--path')
    parser.add_argument('--timeout', type=int)
    parser.add_argument('--until')
    parser.add_argument('--ms', type=int, default=0)
    parser.add_argument('--grep')
    parser.add_argument('--key')
    parser.add_argument('--xml', default='/tmp/view.xml')
    args = parser.parse_args()

    device = args.device

    # determine find kind/value
    if args.testid:
        args.find_kind, args.find_value = 'testid', args.testid
    elif args.text:
        args.find_kind, args.find_value = 'text', args.text
    elif args.desc:
        args.find_kind, args.find_value = 'desc', args.desc
    else:
        args.find_kind, args.find_value = None, None

    actions = {
        'dump': cmd_dump,
        'find': cmd_find,
        'tap': cmd_tap,
        'text': cmd_text,
        'swipe': cmd_swipe,
        'cap': cmd_cap,
        'wait': cmd_wait,
        'assert': cmd_assert,
        'sleep': cmd_sleep,
        'dumpsys-services': cmd_dumpsys_services,
        'dumpsys-power': cmd_dumpsys_power,
        'ss': cmd_ss,
        'keyevent': cmd_keyevent,
    }
    action = args.action.replace('_', '-')
    if action not in actions:
        print('unknown action', action, file=sys.stderr)
        sys.exit(3)
    sys.exit(actions[action](device, args))

if __name__ == '__main__':
    main()

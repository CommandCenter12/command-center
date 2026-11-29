#!/usr/bin/env python3
"""Read FlashForge AD5X status over its TCP command port.
As a script: prints a printer JSON fragment for tools/merge-data.js.
As a module: read_printer() returns the same values as a dict."""
import json, os, re, socket, sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))

def load_env(path=os.path.join(HERE, 'printer.env')):
    out = {}
    try:
        for line in open(path):
            if '=' in line and not line.lstrip().startswith('#'):
                k, v = line.split('=', 1); out[k.strip()] = v.strip()
    except OSError:
        pass
    return out

def ask(ip, port, cmd):
    s = socket.create_connection((ip, port), timeout=4)
    s.sendall(cmd + b'\r\n')
    buf = b''
    try:
        while True:
            c = s.recv(4096)
            if not c: break
            buf += c
            if buf.rstrip().endswith(b'ok'): break
    except socket.timeout:
        pass
    s.close()
    return buf.decode(errors='replace')

def grab(pattern, text):
    m = re.search(pattern, text)
    return m.group(1).strip() if m else None

JOB_STATE = os.path.join(HERE, '.printer_job.json')   # local only: when this job was first seen
SEARCH_DIRS = [os.path.expanduser(d) for d in ('~/Downloads', '~/Desktop', '~/Documents')]

def find_materials(job):
    """Materials used by the job, read from its .3mf if that file is on this Mac (the printer's
    command port doesn't report them). Returns e.g. 'PETG,PLA' or None."""
    if not job or not job.lower().endswith('.3mf'):
        return None
    import zipfile
    for d in SEARCH_DIRS:
        for root, _dirs, files in os.walk(d):
            if job in files:
                try:
                    z = zipfile.ZipFile(os.path.join(root, job))
                    types = json.loads(z.read('Metadata/project_settings.config')).get('filament_type') or []
                    used = set()
                    try:   # extruders the objects actually use (1-based)
                        used = {int(x) for x in re.findall(r'key="extruder" value="(\d+)"', z.read('Metadata/model_settings.config').decode())}
                    except (KeyError, ValueError):
                        pass
                    picked = [types[i - 1] for i in sorted(used) if 0 < i <= len(types)] or types[:1]
                    return ','.join(sorted(set(picked))) or None
                except (OSError, KeyError, ValueError, zipfile.BadZipFile):
                    return None
    return None

def job_times(job, pct, printing):
    """Elapsed / total / left in seconds, estimated from how fast the percentage rises."""
    import time
    now = time.time()
    try:
        st = json.load(open(JOB_STATE))
    except (OSError, ValueError):
        st = {}
    if not printing or not job:
        return None, None, None
    if st.get('job') != job or pct < st.get('pct0', 0):
        st = {'job': job, 't0': now, 'pct0': pct}
        try:
            json.dump(st, open(JOB_STATE, 'w'))
        except OSError:
            pass
    if pct is None or pct <= st['pct0']:
        return None, None, None
    rate = (now - st['t0']) / (pct - st['pct0'])          # seconds per 1%
    elapsed = (now - st['t0']) + st['pct0'] * rate
    total = 100 * rate
    return round(elapsed), round(total), round(max(0, total - elapsed))

def read_printer(ip=None, port=None):
    env = load_env()
    ip = ip or env.get('PRINTER_IP')
    port = int(port or env.get('PRINTER_PORT', 8899))
    if not ip:
        raise RuntimeError('no printer IP: set PRINTER_IP in tools/printer.env')
    status = ask(ip, port, b'~M119')
    temps = ask(ip, port, b'~M105')
    prog = ask(ip, port, b'~M27')
    machine = (grab(r'MachineStatus:[ \t]*(\S+)', status) or 'unknown')
    current = grab(r'CurrentFile:[ \t]*([^\r\n]*)', status) or None
    nozzle = grab(r'T0:\s*([\d.]+)', temps) or grab(r'T:\s*([\d.]+)', temps)
    nozzle_t = grab(r'T0:\s*[\d.]+\s*/\s*([\d.]+)', temps) or grab(r'T:\s*[\d.]+\s*/\s*([\d.]+)', temps)
    bed = grab(r'B:\s*([\d.]+)', temps)
    bed_t = grab(r'B:\s*[\d.]+\s*/\s*([\d.]+)', temps)
    pct = grab(r'byte\s*(\d+)\s*/\s*100', prog)
    layer = re.search(r'Layer:\s*(\d+)\s*/\s*(\d+)', prog)
    up = machine.upper()
    if up in ('BUILDING_FROM_SD', 'BUILDING', 'PRINTING'): state = 'printing'
    elif 'PAUSE' in up: state = 'paused'
    elif 'READY' in up: state = 'idle'
    else: state = machine.lower()
    pct = int(pct) if pct is not None else None
    elapsed, total, left = job_times(current, pct, state in ('printing', 'paused'))
    return {
        'name': 'FlashForge AD5X',
        'status': state,
        'job': current,
        'progress': pct,
        'layer': int(layer.group(1)) if layer else None,
        'layers': int(layer.group(2)) if layer else None,
        'elapsed_s': elapsed, 'total_s': total, 'left_s': left,
        'nozzle_temp': float(nozzle) if nozzle else None,
        'nozzle_target': float(nozzle_t) if nozzle_t else None,
        'bed_temp': float(bed) if bed else None,
        'bed_target': float(bed_t) if bed_t else None,
        'filament': find_materials(current) if state in ('printing', 'paused') else None,
        'as_of': datetime.now(timezone.utc).isoformat(),
    }

if __name__ == '__main__':
    try:
        p = read_printer(*(sys.argv[1:3]))
    except (OSError, RuntimeError) as e:
        sys.exit(f'printer did not answer: {e}')
    nozzle_key = 'nozzle_c'; bed_key = 'bed_c'
    p[nozzle_key] = p.pop('nozzle_temp'); p[bed_key] = p.pop('bed_temp')
    print(json.dumps({'printer': p}))


# Print controls over the same TCP port (FlashForge Adventurer command set).
CONTROL = {'pause': b'~M25', 'resume': b'~M24', 'cancel': b'~M26'}

def control_printer(action, ip=None, port=None):
    """Send pause / resume / cancel. Returns the printer's raw reply."""
    if action not in CONTROL:
        raise ValueError('unknown action: ' + str(action))
    env = load_env()
    ip = ip or env.get('PRINTER_IP')
    port = int(port or env.get('PRINTER_PORT', 8899))
    if not ip:
        raise RuntimeError('no printer IP: set PRINTER_IP in tools/printer.env')
    return ask(ip, port, CONTROL[action])

"""Count original trace rows only. This is not a live certification."""
from collections import Counter
from pathlib import Path
import re
data = {}
for line in (Path(__file__).resolve().parents[1]/"docs/requirements/TRACEABILITY.md").read_text().splitlines():
    if not line.startswith("| REQ-"):
        continue
    cells = [s.strip() for s in line.split("|")]
    key = cells[1]
    states = [v for v in cells if v in ("DONE","PARTIAL","TODO","BLOCKED")]
    if len(states)!=1 or key in data:
        raise ValueError(key)
    data[key]=states[0]
for scope in ["D","M1","M2","M3","D|M1|M2|M3",".+"]:
    counts=Counter(v for k,v in data.items() if re.fullmatch(r"REQ-("+scope+r")-\d+",k))
    n=sum(counts.values())
    print(scope,dict(counts),f"{counts['DONE']}/{n} = {counts['DONE']/n:.1%}")

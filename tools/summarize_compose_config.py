#!/usr/bin/env python3
"""Print a secret-free deployment summary from Compose JSON on stdin."""

from __future__ import annotations

import json
import sys
from typing import Any


def names(value: Any) -> list[str]:
    if isinstance(value, dict):
        return sorted(str(name) for name in value)
    if isinstance(value, list):
        return sorted(str(name) for name in value)
    return []


def summary_lines(configuration: dict[str, Any]) -> list[str]:
    services = configuration.get("services", {})
    networks = configuration.get("networks", {})
    postgres = services.get("postgres", {})
    gateway = services.get("agent-gateway", {})
    control = networks.get("control", {})
    lines = [
        f"project={configuration.get('name', 'missing')}",
        f"services={','.join(sorted(services))}",
        f"control_internal={str(control.get('internal')).lower()}",
        f"postgres_networks={','.join(names(postgres.get('networks')))}",
        f"postgres_ports={len(postgres.get('ports', []))}",
        f"gateway_networks={','.join(names(gateway.get('networks')))}",
    ]

    for port in gateway.get("ports", []):
        lines.append(
            "gateway_port="
            f"{port.get('host_ip')}:{port.get('published')}->{port.get('target')}"
        )

    for service_name, service in (("postgres", postgres), ("agent-gateway", gateway)):
        for volume in service.get("volumes", []):
            lines.append(
                "volume="
                f"{service_name}:{volume.get('source')}->{volume.get('target')}"
                f":read_only={str(volume.get('read_only', False)).lower()}"
            )

    lines.extend(
        (
            f"gateway_mem_limit={gateway.get('mem_limit')}",
            f"gateway_pids_limit={gateway.get('pids_limit')}",
            f"gateway_cpus_present={str('cpus' in gateway).lower()}",
            f"postgres_healthcheck={str('healthcheck' in postgres).lower()}",
            f"gateway_healthcheck={str('healthcheck' in gateway).lower()}",
        )
    )
    return lines


def main() -> int:
    try:
        configuration = json.load(sys.stdin)
    except (json.JSONDecodeError, OSError) as error:
        print(f"FAIL: invalid Compose JSON: {type(error).__name__}", file=sys.stderr)
        return 1

    for line in summary_lines(configuration):
        print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

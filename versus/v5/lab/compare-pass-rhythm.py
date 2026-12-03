"""Compare the same directly controlled ground flights and subsequent passes by fixture."""
import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
from statistics import mean, median


def provider_match(root, match, sources):
    def checked(suffix):
        name = f"data/matches/{match}/{match}_{suffix}"
        file = root / name
        if hashlib.sha256(file.read_bytes()).hexdigest() != sources["sha256Uncompressed"][name]:
            raise ValueError(f"Tracking source changed: {name}")
        return file
    meta = json.loads(checked("match.json").read_text(encoding="utf-8"))
    with checked("dynamic_events.csv").open(encoding="utf-8-sig", newline="") as stream:
        events = sorted((r for r in csv.DictReader(stream) if r["event_type"] == "player_possession"),
                        key=lambda r: int(r["frame_start"]))
    flights, possessions = [], []
    for kick, receipt in zip(events, events[1:]):
        if (kick["end_type"] != "pass" or kick["high_pass"] != "False" or kick["pass_outcome"] != "successful"
            or kick["period"] != receipt["period"] or kick["team_id"] != receipt["team_id"]
            or kick["player_targeted_id"] != receipt["player_id"] or receipt["start_type"] != "pass_reception"
            or kick["is_player_possession_end_matched"] != "True" or receipt["is_player_possession_start_matched"] != "True"):
            continue
        dx = (float(receipt["x_start"]) - float(kick["x_end"])) * 105 / meta["pitch_length"]
        dy = (float(receipt["y_start"]) - float(kick["y_end"])) * 68 / meta["pitch_width"]
        dt = (int(receipt["frame_start"]) - int(kick["frame_end"])) / 10
        distance = math.hypot(dx, dy)
        if not (.2 <= dt <= 5 and 2 <= distance <= 76 and 2 <= distance / dt <= 40):
            continue
        flights.append([dt, distance, dx])
        if receipt["end_type"] == "pass" and receipt["player_targeted_id"] and receipt["is_player_possession_end_matched"] == "True":
            held = (int(receipt["frame_end"]) - int(receipt["frame_start"])) / 10
            third = max(0, min(2, int((52.5 + float(receipt["x_start"]) * 105 / meta["pitch_length"]) // 35)))
            possessions.append([held, int(receipt["player_targeted_id"] == kick["player_id"]), third])
    gains = {"passReception": [], "interception": [], "looseRecovery": []}
    classes = {"pass_reception": "passReception", "pass_interception": "interception", "recovery": "looseRecovery"}
    for e in events:
        kind = classes.get(e["start_type"])
        if (kind and e["end_type"] == "pass" and e["player_targeted_id"]
            and e["is_player_possession_start_matched"] == "True" and e["is_player_possession_end_matched"] == "True"):
            gains[kind].append((int(e["frame_end"]) - int(e["frame_start"])) / 10)
    tags = {"targeted": sum(e["end_type"] == "pass" and bool(e["player_targeted_id"]) for e in events),
            "clearances": sum(e["end_type"] == "clearance" for e in events)}
    time = meta["home_team_playing_time"]
    return {"id": match, "attempts": sum(e["end_type"] == "pass" for e in events),
            "inPlayMinutes": time["minutes_tip"] + time["minutes_otip"], "flights": flights, "possessions": possessions,
            "tags": tags, "gains": gains}


def describe(rows):
    by_fixture = []
    for r in rows:
        flights, possessions = r["flights"], r["possessions"]
        result = {"attempts": r["attempts"], "inPlayMinutes": r["inPlayMinutes"],
                  "attemptsPerInPlayMinute": r["attempts"] / r["inPlayMinutes"],
                  "medianFlightSeconds": median(f[0] for f in flights), "medianDistanceMetres": median(f[1] for f in flights),
                  "meanForwardMetres": mean(f[2] for f in flights), "medianReceiptToPassSeconds": median(p[0] for p in possessions),
                  "releasedWithinOneSecond": mean(p[0] <= 1 for p in possessions), "returnToSenderShare": mean(p[1] for p in possessions)}
        for i, zone in enumerate(["Own", "Middle", "Final"]):
            subset = [p for p in possessions if p[2] == i]
            result["medianHeld" + zone] = median(p[0] for p in subset) if subset else None
        for k, n in r["tags"].items():
            result[k + "PerInPlayMinute"] = n / r["inPlayMinutes"]
        for kind, durations in r["gains"].items():
            result[kind + "ToPassesPerInPlayMinute"] = len(durations) / r["inPlayMinutes"]
            result[kind + "ToPassSeconds"] = median(durations) if durations else None
        by_fixture.append({"id": r["id"], **result})
    ranges = {}
    for k in result:
        data = [r[k] for r in by_fixture if r[k] is not None]
        ranges[k] = {"median": median(data), "minimum": min(data), "maximum": max(data)}
    return {"fixtures": len(rows), "linkedFlights": sum(len(r["flights"]) for r in rows),
            "nextPasses": sum(len(r["possessions"]) for r in rows), "acrossFixtures": ranges, "byFixture": by_fixture}


def main():
    parser = argparse.ArgumentParser()
    for name in ["provider", "v4", "v5", "out"]:
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    sources = json.loads((args.provider / "sources.json").read_text(encoding="utf-8"))
    files = sorted((args.provider / "data/matches").glob("*/*_dynamic_events.csv"))
    real = describe([provider_match(args.provider, f.parent.name, sources) for f in files])
    result = {"format": "yffm-v5-passing-rhythm-1", "trackingRevision": sources["revision"],
              "scope": "All tagged passes per source's in-play minute. Timing and distance use linked, completed ground passes; flight 0.2–5 s, 2–76 m and 2–40 m/s. Holding ends at the same receiver's next intended pass, including failed attempts. Each fixture has equal weight. Public event and engine tagging can differ.",
              "skillCorner": real}
    pair_ids = None
    for engine in ["v4", "v5"]:
        report = json.loads(getattr(args, engine).read_text(encoding="utf-8"))
        ids = [r["id"] for r in report["rows"]]
        if report["engine"] != engine or len(set(ids)) != len(ids) or (pair_ids is not None and pair_ids != ids):
            raise ValueError("Fixture IDs or engine version mismatch")
        pair_ids = ids
        result[engine] = {"sourceDigest": report["sourceDigest"], **describe(report["rows"])}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_bytes((json.dumps(result, indent=2) + "\n").encode())


if __name__ == "__main__":
    main()

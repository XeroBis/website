"""Equipment ticked on each exercise entry (workouts, templates, saved
circuits, the live session), its checks, stats, files and catalog changes."""

import pytest

from tests.workout.conftest import URL, strength, workout_body

S = f"{URL}/session"


@pytest.fixture
def eq(client, ex) -> dict[str, int]:
    """Equipment name -> id (Barbell and Bench, from the Bench press)."""
    bench = client.get(f"{URL}/exercises/{ex['Bench press']}").json()
    return {e["name"]: e["id"] for e in bench["equipments"]}


def _ticked(entry: dict) -> list[str]:
    return [e["name"] for e in entry["equipments"]]


def _bench(ex, eq, *names: str, sets=((10, 40),)) -> dict:
    return strength(ex["Bench press"], *sets) | {
        "equipment_ids": [eq[n] for n in names]
    }


def test_workout_entries_keep_their_equipment(client, ex, eq):
    circuit = {
        "type": "circuit",
        "exercises": [
            {"exercise_id": ex["Squat"], "sets": [{"reps": 5}]}
            | {"equipment_ids": [eq["Barbell"]]}
        ],
    }
    # Repeats dropped; listed by name whatever the order sent.
    entries = [_bench(ex, eq, "Bench", "Barbell", "Bench"), circuit]
    r = client.post(f"{URL}/workouts", json=workout_body(entries=entries))
    assert r.status_code == 201, r.text
    bench, circ = r.json()["exercises"]
    assert _ticked(bench) == ["Barbell", "Bench"]
    assert _ticked(circ["exercises"][0]) == ["Barbell"]

    plain = workout_body(entries=[strength(ex["Bench press"], (10, 40))])
    r = client.put(f"{URL}/workouts/{r.json()['id']}", json=plain)
    assert r.json()["exercises"][0]["equipments"] == []


def test_equipment_must_be_the_exercises(client, ex, eq):
    # The Bench belongs to the Bench press, not the Squat.
    wrong = strength(ex["Squat"], (5, 100)) | {"equipment_ids": [eq["Bench"]]}
    r = client.post(f"{URL}/workouts", json=workout_body(entries=[wrong]))
    assert r.status_code == 422
    assert r.json()["detail"] == "Equipment not available for this exercise"
    r = client.post(f"{URL}/templates", json={"name": "T", "exercises": [wrong]})
    assert r.status_code == 422
    member = {"exercise_id": ex["Squat"], "sets": [{"reps": 5}]}
    member["equipment_ids"] = [999999]
    r = client.post(f"{URL}/circuits", json={"name": "C", "exercises": [member]})
    assert r.status_code == 422
    assert client.get(f"{URL}/workouts").json() == []


def test_template_and_circuit_keep_equipment(client, ex, eq):
    r = client.post(
        f"{URL}/templates",
        json={"name": "Push", "exercises": [_bench(ex, eq, "Bench")]},
    )
    assert _ticked(r.json()["exercises"][0]) == ["Bench"]
    member = {"exercise_id": ex["Squat"], "sets": [{"reps": 5}]}
    member["equipment_ids"] = [eq["Barbell"]]
    r = client.post(f"{URL}/circuits", json={"name": "Legs", "exercises": [member]})
    assert _ticked(r.json()["exercises"][0]) == ["Barbell"]


def test_session_from_template_or_repeat_keeps_equipment(
    client, other_client, ex, eq, add_workout
):
    t = client.post(
        f"{URL}/templates",
        json={"name": "Push", "exercises": [_bench(ex, eq, "Bench")]},
    ).json()
    r = client.post(S, json={"template_id": t["id"]})
    assert _ticked(r.json()["exercises"][0]) == ["Bench"]
    client.delete(S)

    w = add_workout(entries=[_bench(ex, eq, "Barbell", "Bench")])
    r = other_client.post(S, json={"workout_id": w["id"], "user_id": client.user_id})
    assert r.status_code == 201
    assert _ticked(r.json()["exercises"][0]) == ["Barbell", "Bench"]


def test_tick_equipment_in_the_session(client, other_client, ex, eq):
    client.post(S, json={})
    row = client.post(f"{S}/exercises", json={"exercise_id": ex["Bench press"]})
    row = row.json()
    assert row["equipments"] == []
    url = f"{S}/exercises/{row['id']}/equipments"

    r = client.put(url, json={"equipment_ids": [eq["Bench"]]})
    assert r.status_code == 200, r.text
    assert _ticked(r.json()) == ["Bench"]
    # Keeping one and adding another.
    r = client.put(url, json={"equipment_ids": [eq["Barbell"], eq["Bench"]]})
    assert _ticked(r.json()) == ["Barbell", "Bench"]

    squat = client.post(f"{S}/exercises", json={"exercise_id": ex["Squat"]}).json()
    r = client.put(
        f"{S}/exercises/{squat['id']}/equipments",
        json={"equipment_ids": [eq["Bench"]]},
    )
    assert r.status_code == 422
    other_client.post(S, json={})
    assert other_client.put(url, json={"equipment_ids": []}).status_code == 404

    set_ = client.post(f"{S}/exercises/{row['id']}/sets", json={"reps": 5}).json()
    done = client.post(f"{S}/finish", json={"checked_set_ids": [set_["id"]]}).json()
    assert _ticked(done["exercises"][0]) == ["Barbell", "Bench"]


def test_progression_has_one_line_per_combination(client, ex, eq, add_workout):
    add_workout("2026-10-05", [_bench(ex, eq, "Barbell", "Bench", sets=[(5, 80)])])
    add_workout("2026-10-12", [_bench(ex, eq, "Bench", "Barbell", sets=[(5, 85)])])
    add_workout("2026-10-13", [_bench(ex, eq, sets=[(10, 20)])])
    add_workout("2026-10-14", [_bench(ex, eq, "Bench", sets=[(10, 30)])])

    progression = client.get(f"{URL}/stats").json()["progression"]
    lines = [
        (
            [e["name"] for e in p["equipments"]],
            [x["max_weight_kg"] for x in p["points"]],
        )
        for p in progression
    ]
    assert lines == [([], [20]), (["Barbell", "Bench"], [80, 85]), (["Bench"], [30])]
    assert {p["exercise_id"] for p in progression} == {ex["Bench press"]}


def test_files_round_trip_equipment(client, ex, eq, add_workout):
    add_workout("2026-10-05", [_bench(ex, eq, "Bench")])
    exported = client.get(f"{URL}/workouts/export").json()
    assert exported[0]["exercises"][0]["equipments"] == ["Bench"]

    client.delete(f"{URL}/workouts/{client.get(f'{URL}/workouts').json()[0]['id']}")
    other = exported[0] | {"date": "2026-10-06"}
    other["exercises"] = [exported[0]["exercises"][0] | {"equipments": ["BARBELL"]}]
    unknown = exported[0] | {"date": "2026-10-07"}
    unknown["exercises"] = [exported[0]["exercises"][0] | {"equipments": ["Rack"]}]
    r = client.post(f"{URL}/workouts/import", json=[*exported, other, unknown])
    assert r.json() == {
        "created": 2,
        "updated": 0,
        "skipped": 1,
        "ignored": ["2026-10-07 (unknown equipment for Bench press: Rack)"],
    }
    workouts = client.get(f"{URL}/workouts").json()
    assert [_ticked(w["exercises"][0]) for w in workouts] == [["Barbell"], ["Bench"]]

    # Same workout, other equipment: not a duplicate.
    again = exported[0] | {"exercises": [exported[0]["exercises"][0]]}
    again["exercises"][0] = again["exercises"][0] | {"equipments": []}
    r = client.post(f"{URL}/workouts/import", json=[exported[0], again])
    assert (r.json()["created"], r.json()["skipped"]) == (1, 1)


def test_templates_and_circuits_files_round_trip(client, ex, eq):
    client.post(
        f"{URL}/templates",
        json={"name": "Push", "exercises": [_bench(ex, eq, "Bench")]},
    )
    member = {"exercise_id": ex["Bench press"], "sets": [{"reps": 5}]}
    member["equipment_ids"] = [eq["Barbell"]]
    client.post(f"{URL}/circuits", json={"name": "C", "exercises": [member]})
    templates = client.get(f"{URL}/templates/export").json()
    circuits = client.get(f"{URL}/circuits/export").json()
    assert templates[0]["exercises"][0]["equipments"] == ["Bench"]
    assert circuits[0]["exercises"][0]["equipments"] == ["Barbell"]

    client.delete(f"{URL}/templates/{client.get(f'{URL}/templates').json()[0]['id']}")
    client.delete(f"{URL}/circuits/{client.get(f'{URL}/circuits').json()[0]['id']}")
    assert client.post(f"{URL}/templates/import", json=templates).json()["created"] == 1
    assert client.post(f"{URL}/circuits/import", json=circuits).json()["created"] == 1
    assert _ticked(client.get(f"{URL}/templates").json()[0]["exercises"][0]) == [
        "Bench"
    ]
    assert _ticked(client.get(f"{URL}/circuits").json()[0]["exercises"][0]) == [
        "Barbell"
    ]


def test_catalog_changes_drop_the_links(client, admin, ex, eq, add_workout):
    w = add_workout(entries=[_bench(ex, eq, "Barbell", "Bench")])
    body = {"name": "Bench press", "type": "strength", "equipments": ["Barbell"]}
    assert (
        admin.put(f"{URL}/exercises/{ex['Bench press']}", json=body).status_code == 200
    )
    entry = client.get(f"{URL}/workouts/{w['id']}").json()["exercises"][0]
    assert _ticked(entry) == ["Barbell"]

    assert admin.delete(f"{URL}/equipments/{eq['Barbell']}").status_code == 204
    entry = client.get(f"{URL}/workouts/{w['id']}").json()["exercises"][0]
    assert entry["equipments"] == []
    assert [s["weight_kg"] for s in entry["sets"]] == [40]


def test_merge_gives_the_target_the_sources_equipment(client, admin, ex, eq):
    machine = client.post(
        f"{URL}/exercises",
        json={"name": "Chest press", "type": "strength", "equipments": ["Machine"]},
    ).json()
    entry = strength(machine["id"], (10, 50)) | {
        "equipment_ids": [machine["equipments"][0]["id"]]
    }
    w = client.post(f"{URL}/workouts", json=workout_body(entries=[entry])).json()

    r = admin.post(
        f"{URL}/exercises/{machine['id']}/merge", json={"into_id": ex["Bench press"]}
    )
    assert [e["name"] for e in r.json()["equipments"]] == [
        "Barbell",
        "Bench",
        "Machine",
    ]
    moved = client.get(f"{URL}/workouts/{w['id']}").json()["exercises"][0]
    assert moved["exercise_id"] == ex["Bench press"]
    assert _ticked(moved) == ["Machine"]


def test_other_users_see_the_equipment(client, other_client, ex, eq, add_workout):
    add_workout(entries=[_bench(ex, eq, "Bench")])
    workouts = other_client.get(f"{URL}/workouts?user_id={client.user_id}").json()
    assert _ticked(workouts[0]["exercises"][0]) == ["Bench"]

"""Settings defined on an equipment (name, text or number) and their values on
exercise entries: workouts, templates, saved circuits, the live session
(copy and pre-fill), catalog changes and files."""

import pytest

from tests.workout.conftest import URL, strength, workout_body

S = f"{URL}/session"


@pytest.fixture
def machine(client) -> dict:
    """A "Machine" with Seat (number) and Grip (text), and a "Chest press"
    exercise using it and a "Bench": `{exercise, machine, bench, seat, grip}`
    ids."""
    r = client.post(
        f"{URL}/equipments",
        json={
            "name": "Machine",
            "settings": [
                {"name": "Seat", "type": "number"},
                {"name": "Grip", "type": "text"},
            ],
        },
    )
    assert r.status_code == 201, r.text
    eq = r.json()
    r = client.post(
        f"{URL}/exercises",
        json={
            "name": "Chest press",
            "type": "strength",
            "equipments": ["Machine", "Bench"],
        },
    )
    exercise = r.json()
    bench = next(e for e in exercise["equipments"] if e["name"] == "Bench")
    seat, grip = eq["settings"]
    return {
        "exercise": exercise["id"],
        "machine": eq["id"],
        "bench": bench["id"],
        "seat": seat["id"],
        "grip": grip["id"],
    }


def _entry(mc, *, equipment=("machine",), seat=None, grip=None, sets=((10, 50),)):
    values = []
    if seat is not None:
        values.append({"setting_id": mc["seat"], "value": seat})
    if grip is not None:
        values.append({"setting_id": mc["grip"], "value": grip})
    return strength(mc["exercise"], *sets) | {
        "equipment_ids": [mc[name] for name in equipment],
        "setting_values": values,
    }


def _values(entry: dict) -> dict[str, object]:
    return {v["name"]: v["value"] for v in entry["setting_values"]}


def _post_workout(client, *entries, day="2026-10-05") -> dict:
    r = client.post(f"{URL}/workouts", json=workout_body(day, entries=list(entries)))
    assert r.status_code == 201, r.text
    return r.json()


# ── catalog ──────────────────────────────────────────────────────────────────


def test_equipment_is_created_with_its_settings(client):
    r = client.post(
        f"{URL}/equipments",
        json={
            "name": "Leg press",
            # An id sent on creation is ignored.
            "settings": [
                {"id": 999, "name": " Seat ", "type": "number"},
                {"name": "Feet", "type": "text"},
            ],
        },
    )
    assert r.status_code == 201, r.text
    settings = r.json()["settings"]
    assert [(st["name"], st["type"]) for st in settings] == [
        ("Seat", "number"),
        ("Feet", "text"),
    ]
    assert settings[0]["id"] != 999
    listed = client.get(f"{URL}/equipments").json()
    assert listed[0]["settings"] == settings


@pytest.mark.parametrize(
    "settings",
    [
        [{"name": "Seat", "type": "number"}, {"name": "seat", "type": "text"}],
        [{"name": "x" * 51, "type": "number"}],
        [{"name": " ", "type": "number"}],
        [{"name": "Seat", "type": "angle"}],
        [{"name": f"S{i}", "type": "text"} for i in range(11)],
    ],
)
def test_invalid_settings_are_422(client, settings):
    r = client.post(f"{URL}/equipments", json={"name": "Q", "settings": settings})
    assert r.status_code == 422
    assert client.get(f"{URL}/equipments").json() == []


def test_admin_edits_the_settings(client, admin, machine):
    url = f"{URL}/equipments/{machine['machine']}"
    body = {"name": "Machine", "settings": []}
    r = client.put(url, json=body)
    assert r.status_code == 403
    assert r.json()["detail"] == "Admin only"

    # Renamed, reordered, one added, Grip removed.
    r = admin.put(
        url,
        json={
            "name": "Machine",
            "settings": [
                {"name": "Back", "type": "number"},
                {"id": machine["seat"], "name": "Seat height", "type": "number"},
            ],
        },
    )
    assert r.status_code == 200, r.text
    assert [
        (st["name"], st["id"] == machine["seat"]) for st in r.json()["settings"]
    ] == [
        ("Back", False),
        ("Seat height", True),
    ]
    # Without `settings`, they stay.
    r = admin.put(url, json={"name": "Machine 2"})
    assert [st["name"] for st in r.json()["settings"]] == ["Back", "Seat height"]
    # A setting of another equipment.
    other = client.post(
        f"{URL}/equipments",
        json={"name": "Other", "settings": [{"name": "X", "type": "text"}]},
    ).json()
    r = admin.put(
        url,
        json={
            "name": "Machine",
            "settings": [
                {"id": other["settings"][0]["id"], "name": "X", "type": "text"}
            ],
        },
    )
    assert r.status_code == 422
    assert r.json()["detail"] == "Unknown setting"


def test_type_is_locked_once_a_value_exists(client, admin, machine):
    url = f"{URL}/equipments/{machine['machine']}"
    retyped = {
        "name": "Machine",
        "settings": [
            {"id": machine["seat"], "name": "Seat", "type": "text"},
            {"id": machine["grip"], "name": "Grip", "type": "number"},
        ],
    }
    # No value yet: allowed, then back.
    assert admin.put(url, json=retyped).status_code == 200
    back = {
        "name": "Machine",
        "settings": [
            {"id": machine["seat"], "name": "Seat", "type": "number"},
            {"id": machine["grip"], "name": "Grip", "type": "text"},
        ],
    }
    assert admin.put(url, json=back).status_code == 200

    client.post(
        f"{URL}/templates",
        json={"name": "T", "exercises": [_entry(machine, seat=4)]},
    )
    r = admin.put(url, json=retyped)
    assert r.status_code == 409
    assert r.json()["detail"] == "Seat has values: its type can't change"
    equipments = client.get(f"{URL}/equipments").json()
    seat = next(e for e in equipments if e["name"] == "Machine")["settings"][0]
    assert seat["type"] == "number"


def test_deleting_a_setting_deletes_its_values(client, admin, machine):
    w = _post_workout(client, _entry(machine, seat=4, grip="wide"))
    r = admin.put(
        f"{URL}/equipments/{machine['machine']}",
        json={
            "name": "Machine",
            "settings": [{"id": machine["grip"], "name": "Grip", "type": "text"}],
        },
    )
    assert r.status_code == 200
    entry = client.get(f"{URL}/workouts/{w['id']}").json()["exercises"][0]
    assert _values(entry) == {"Grip": "wide"}


def test_catalog_changes_drop_the_values(client, admin, machine):
    w = _post_workout(client, _entry(machine, seat=4, grip="wide"))
    body = {"name": "Chest press", "type": "strength", "equipments": ["Bench"]}
    r = admin.put(f"{URL}/exercises/{machine['exercise']}", json=body)
    assert r.status_code == 200
    entry = client.get(f"{URL}/workouts/{w['id']}").json()["exercises"][0]
    assert (entry["equipments"], entry["setting_values"]) == ([], [])
    assert [s["weight_kg"] for s in entry["sets"]] == [50]


def test_deleting_the_equipment_drops_the_values(client, admin, machine):
    w = _post_workout(client, _entry(machine, seat=4))
    assert admin.delete(f"{URL}/equipments/{machine['machine']}").status_code == 204
    entry = client.get(f"{URL}/workouts/{w['id']}").json()["exercises"][0]
    assert entry["setting_values"] == []


# ── entries ──────────────────────────────────────────────────────────────────


def test_workout_entries_keep_their_values(client, machine):
    w = _post_workout(client, _entry(machine, seat=4.5, grip="  wide "))
    entry = w["exercises"][0]
    assert entry["setting_values"] == [
        {
            "setting_id": machine["seat"],
            "equipment_id": machine["machine"],
            "name": "Seat",
            "type": "number",
            "value": 4.5,
        },
        {
            "setting_id": machine["grip"],
            "equipment_id": machine["machine"],
            "name": "Grip",
            "type": "text",
            "value": "wide",
        },
    ]
    # Replaced on edit; an empty text is no value.
    body = workout_body(entries=[_entry(machine, seat=5, grip="")])
    r = client.put(f"{URL}/workouts/{w['id']}", json=body)
    assert _values(r.json()["exercises"][0]) == {"Seat": 5}


@pytest.mark.parametrize(
    ("entry", "detail"),
    [
        ({"seat": "4"}, "Seat takes a number"),
        ({"grip": 4}, "Grip takes a text"),
        ({"seat": 4, "equipment": ("bench",)}, None),
        ({"seat": 4, "equipment": ()}, None),
        ({"seat": 1_000_001}, None),
        ({"grip": "x" * 101}, None),
    ],
)
def test_invalid_values_are_422(client, machine, entry, detail):
    body = workout_body(entries=[_entry(machine, **entry)])
    r = client.post(f"{URL}/workouts", json=body)
    assert r.status_code == 422
    if detail is not None:
        assert r.json()["detail"] == detail
    assert client.get(f"{URL}/workouts").json() == []


def test_a_setting_given_twice_is_422(client, machine):
    entry = _entry(machine, seat=4)
    entry["setting_values"] *= 2
    r = client.post(f"{URL}/workouts", json=workout_body(entries=[entry]))
    assert r.status_code == 422


def test_unknown_setting_is_422(client, machine):
    entry = _entry(machine)
    entry["setting_values"] = [{"setting_id": 999999, "value": 1}]
    r = client.post(f"{URL}/workouts", json=workout_body(entries=[entry]))
    assert r.status_code == 422
    assert r.json()["detail"] == "Setting not available for this entry's equipment"


def test_templates_and_circuits_keep_values(client, machine):
    member = _entry(machine, seat=3)
    del member["type"]
    t = client.post(
        f"{URL}/templates",
        json={
            "name": "Push",
            "exercises": [{"type": "circuit", "exercises": [member]}],
        },
    ).json()
    assert _values(t["exercises"][0]["exercises"][0]) == {"Seat": 3}
    r = client.post(f"{URL}/circuits", json={"name": "C", "exercises": [member]})
    assert r.status_code == 201, r.text
    assert _values(r.json()["exercises"][0]) == {"Seat": 3}


def test_other_users_see_the_values(client, other_client, machine):
    _post_workout(client, _entry(machine, seat=4))
    workouts = other_client.get(f"{URL}/workouts?user_id={client.user_id}").json()
    assert _values(workouts[0]["exercises"][0]) == {"Seat": 4}


# ── live session ─────────────────────────────────────────────────────────────


def test_session_from_template_copies_the_values(client, machine):
    t = client.post(
        f"{URL}/templates",
        json={"name": "Push", "exercises": [_entry(machine, seat=3, grip="close")]},
    ).json()
    # A more recent workout doesn't override the template's values.
    _post_workout(client, _entry(machine, seat=7))
    r = client.post(S, json={"template_id": t["id"]})
    assert _values(r.json()["exercises"][0]) == {"Seat": 3, "Grip": "close"}


def test_session_prefills_equipment_copied_without_values(client, machine):
    _post_workout(client, _entry(machine, seat=6, grip="wide"), day="2026-10-01")
    _post_workout(client, _entry(machine, seat=7), day="2026-10-03")
    # A later entry without values doesn't count.
    _post_workout(client, _entry(machine), day="2026-10-04")
    t = client.post(
        f"{URL}/templates", json={"name": "Push", "exercises": [_entry(machine)]}
    ).json()
    r = client.post(S, json={"template_id": t["id"]})
    assert _values(r.json()["exercises"][0]) == {"Seat": 7}


def test_ticking_in_the_session_prefills_from_the_latest(client, other_client, machine):
    _post_workout(client, _entry(machine, seat=6, grip="wide"))
    # Another user's values aren't used.
    other_client.post(S, json={})
    client.post(S, json={})
    row = client.post(f"{S}/exercises", json={"exercise_id": machine["exercise"]})
    row = row.json()
    assert row["setting_values"] == []
    url = f"{S}/exercises/{row['id']}"

    r = client.put(f"{url}/equipments", json={"equipment_ids": [machine["machine"]]})
    assert r.status_code == 200, r.text
    assert _values(r.json()) == {"Seat": 6, "Grip": "wide"}

    r = client.put(
        f"{url}/settings",
        json={"setting_values": [{"setting_id": machine["seat"], "value": 8}]},
    )
    assert r.status_code == 200, r.text
    assert _values(r.json()) == {"Seat": 8}
    # Ticking another equipment keeps the edited values.
    r = client.put(
        f"{url}/equipments",
        json={"equipment_ids": [machine["machine"], machine["bench"]]},
    )
    assert _values(r.json()) == {"Seat": 8}

    set_ = client.post(f"{url}/sets", json={"reps": 5}).json()
    done = client.post(f"{S}/finish", json={"checked_set_ids": [set_["id"]]}).json()
    assert _values(done["exercises"][0]) == {"Seat": 8}


def test_unticking_in_the_session_drops_the_values(client, machine):
    client.post(S, json={})
    row = client.post(f"{S}/exercises", json={"exercise_id": machine["exercise"]})
    url = f"{S}/exercises/{row.json()['id']}"
    client.put(f"{url}/equipments", json={"equipment_ids": [machine["machine"]]})
    client.put(
        f"{url}/settings",
        json={"setting_values": [{"setting_id": machine["seat"], "value": 2}]},
    )
    r = client.put(f"{url}/equipments", json={"equipment_ids": []})
    assert r.json()["setting_values"] == []


def test_session_settings_checks(client, other_client, machine):
    client.post(S, json={})
    row = client.post(f"{S}/exercises", json={"exercise_id": machine["exercise"]})
    url = f"{S}/exercises/{row.json()['id']}/settings"
    value = {"setting_values": [{"setting_id": machine["seat"], "value": 2}]}
    # The machine isn't ticked.
    assert client.put(url, json=value).status_code == 422
    other_client.post(S, json={})
    assert other_client.put(url, json={"setting_values": []}).status_code == 404


# ── files ────────────────────────────────────────────────────────────────────


def test_workout_files_round_trip_the_values(client, machine):
    w = _post_workout(client, _entry(machine, seat=4, grip="wide"))
    exported = client.get(f"{URL}/workouts/export").json()
    assert exported[0]["exercises"][0]["settings"] == [
        {"equipment": "Machine", "name": "Seat", "value": 4.0},
        {"equipment": "Machine", "name": "Grip", "value": "wide"},
    ]
    # The same file again: a duplicate; other values: not one.
    changed = exported[0] | {"exercises": [dict(exported[0]["exercises"][0])]}
    changed["exercises"][0]["settings"] = [
        {"equipment": "machine", "name": "SEAT", "value": 5}
    ]
    r = client.post(f"{URL}/workouts/import", json=[exported[0], changed])
    assert (r.json()["created"], r.json()["skipped"]) == (1, 1)

    client.delete(f"{URL}/workouts/{w['id']}")
    imported = client.get(f"{URL}/workouts").json()
    assert [_values(x["exercises"][0]) for x in imported] == [{"Seat": 5}]


@pytest.mark.parametrize(
    ("setting", "reason"),
    [
        (
            {"equipment": "Machine", "name": "Back", "value": 1},
            "unknown setting for Chest press: Machine Back",
        ),
        (
            {"equipment": "Bench", "name": "Seat", "value": 1},
            "unknown setting for Chest press: Bench Seat",
        ),
        (
            {"equipment": "Machine", "name": "Seat", "value": "high"},
            "number expected for Chest press: Machine Seat",
        ),
    ],
)
def test_import_skips_bad_values(client, machine, setting, reason):
    item = {
        "date": "2026-10-05",
        "duration_minutes": 60,
        "exercises": [
            {
                "type": "exercise",
                "exercise_name": "Chest press",
                "sets": [{"reps": 5}],
                "equipments": ["Machine"],
                "settings": [setting],
            }
        ],
    }
    r = client.post(f"{URL}/workouts/import", json=[item])
    assert r.json()["ignored"] == [f"2026-10-05 ({reason})"]


def test_template_and_circuit_files_round_trip_the_values(client, machine):
    member = _entry(machine, seat=2)
    del member["type"]
    client.post(
        f"{URL}/templates",
        json={"name": "Push", "exercises": [_entry(machine, seat=3)]},
    )
    client.post(f"{URL}/circuits", json={"name": "C", "exercises": [member]})
    templates = client.get(f"{URL}/templates/export").json()
    circuits = client.get(f"{URL}/circuits/export").json()
    client.delete(f"{URL}/templates/{client.get(f'{URL}/templates').json()[0]['id']}")
    client.delete(f"{URL}/circuits/{client.get(f'{URL}/circuits').json()[0]['id']}")
    assert client.post(f"{URL}/templates/import", json=templates).json()["created"] == 1
    assert client.post(f"{URL}/circuits/import", json=circuits).json()["created"] == 1
    template = client.get(f"{URL}/templates").json()[0]
    circuit = client.get(f"{URL}/circuits").json()[0]
    assert _values(template["exercises"][0]) == {"Seat": 3}
    assert _values(circuit["exercises"][0]) == {"Seat": 2}


def test_equipments_file_carries_the_settings(admin, machine):
    exported = admin.get(f"{URL}/admin/equipments/export").json()
    assert exported == [
        "Bench",
        {
            "name": "Machine",
            "settings": [
                {"name": "Seat", "type": "number"},
                {"name": "Grip", "type": "text"},
            ],
        },
    ]
    r = admin.post(
        f"{URL}/admin/equipments/import",
        json=[
            *exported,
            "Rope",
            {"name": "Rack", "settings": [{"name": "Pins", "type": "number"}]},
            {"name": "Bad", "settings": [{"name": "X", "type": "angle"}]},
        ],
    )
    assert r.json()["created"] == 2
    assert r.json()["ignored"][:2] == [
        "Bench (already there)",
        "Machine (already there)",
    ]
    assert r.json()["ignored"][2].startswith("Bad (")
    rack = next(e for e in admin.get(f"{URL}/equipments").json() if e["name"] == "Rack")
    assert [(st["name"], st["type"]) for st in rack["settings"]] == [("Pins", "number")]

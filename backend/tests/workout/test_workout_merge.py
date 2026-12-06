"""Merging an exercise into another (admin only)."""

from tests.workout.conftest import URL, strength


def _use_everywhere(client, exercise_id: int) -> None:
    """A template, a saved circuit and a live session using `exercise_id`."""
    member = {"exercise_id": exercise_id, "sets": [{"reps": 8}]}
    entries = [
        strength(exercise_id, (5, 80)),
        {"type": "circuit", "exercises": [member]},
    ]
    t = client.post(f"{URL}/templates", json={"name": "Push", "exercises": entries})
    assert t.status_code == 201, t.text
    c = client.post(f"{URL}/circuits", json={"name": "Core", "exercises": [member]})
    assert c.status_code == 201, c.text
    r = client.post(f"{URL}/session", json={"template_id": t.json()["id"]})
    assert r.status_code == 201, r.text


def test_merge_moves_every_entry_then_deletes(client, admin, ex, add_workout):
    bench = ex["Bench press"]
    dup = client.post(
        f"{URL}/exercises", json={"name": "Barbell bench press", "type": "strength"}
    ).json()["id"]
    add_workout("2026-10-05", [strength(dup, (10, 60), (8, 70))])
    add_workout("2026-10-12", [strength(bench, (5, 80))])
    _use_everywhere(client, dup)

    usage = admin.get(f"{URL}/exercises/{dup}/usage").json()
    assert usage == {"workouts": 2, "templates": 1, "circuits": 1}

    r = admin.post(f"{URL}/exercises/{dup}/merge", json={"into_id": bench})
    assert r.status_code == 200, r.text
    assert r.json()["name"] == "Bench press"
    assert [e["name"] for e in r.json()["equipments"]] == ["Barbell", "Bench"]

    assert client.get(f"{URL}/exercises/{dup}").status_code == 404
    assert admin.get(f"{URL}/exercises/{dup}/usage").status_code == 404
    workouts = client.get(f"{URL}/workouts").json()
    old = next(w for w in workouts if w["date"] == "2026-10-05")
    assert old["exercises"][0]["exercise_id"] == bench
    assert [s["weight_kg"] for s in old["exercises"][0]["sets"]] == [60, 70]
    template = client.get(f"{URL}/templates").json()[0]
    assert template["exercises"][0]["exercise_id"] == bench
    assert template["exercises"][1]["exercises"][0]["exercise_id"] == bench
    assert client.get(f"{URL}/circuits").json()[0]["exercises"][0]["exercise_id"] == (
        bench
    )
    session = client.get(f"{URL}/session").json()
    assert {e["exercise_id"] for e in session["exercises"] if "exercise_id" in e} == {
        bench
    }

    stats = client.get(f"{URL}/stats").json()
    assert stats["top_exercises"] == [{"name": "Bench press", "count": 2}]
    (prog,) = [p for p in stats["progression"] if p["exercise_id"] == bench]
    assert [p["max_weight_kg"] for p in prog["points"]] == [70, 80]


def test_merge_refusals(client, admin, ex):
    bench, squat = ex["Bench press"], ex["Squat"]
    url = f"{URL}/exercises/{bench}/merge"
    assert client.post(url, json={"into_id": squat}).status_code == 403
    assert client.get(f"{URL}/exercises/{bench}/usage").status_code == 403
    assert admin.post(url, json={"into_id": bench}).status_code == 422
    assert admin.post(url, json={"into_id": 999999}).status_code == 404
    r = admin.post(f"{URL}/exercises/999999/merge", json={"into_id": squat})
    assert r.status_code == 404
    assert client.get(f"{URL}/exercises/{bench}").status_code == 200


def test_unused_exercise_merges(admin, ex):
    r = admin.post(
        f"{URL}/exercises/{ex['Running']}/merge", json={"into_id": ex["Squat"]}
    )
    assert r.status_code == 200
    assert admin.get(f"{URL}/exercises/{ex['Running']}").status_code == 404

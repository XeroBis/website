# Data Model

One Postgres database (`website`), one schema per app, plus `core` for what
every app shares. See `decisions.md` "One database, one schema per app".

All constraint/index names follow `core.database.NAMING_CONVENTION`
(`pk_<table>`, `fk_<table>_<col>_<referred>`, `uq_<table>_<col>`, `ix_…`, `ck_…`).

## `core`

| Table | Notes |
|---|---|
| `alembic_version` | Alembic's single migration pointer for the whole database. |
| `users` | Every account, for every app. |
| `user_apps` | Which apps each user may use (access grants), and who may use the MCP. |
| `revoked_tokens` | JWT denylist (logout, refresh rotation). |
| `mcp_tokens` | Personal bearer tokens for the MCP server. |

Models in `backend/core/models.py`.

### `core.users`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | The FK target for every app's per-user rows (`core.users.id`). |
| `email` | text, unique, not null | Login identifier. Stored lowercased, so uniqueness is case-insensitive. |
| `hashed_password` | text, not null | argon2id (pwdlib). |
| `pseudo` | text, not null | Display name, 1–50 chars after trimming. Required at sign-up. |
| `language` | text, not null, default `'fr'` | `'en'` or `'fr'` (`ck_users_language`). |
| `theme` | text, not null, default `'system'` | `'system'`, `'light'` or `'dark'` (`ck_users_theme`). Shared by every app. |
| `is_admin` | boolean, not null, default `false` | Set only by `make seed-user`; read by `require_admin`. |
| `created_at` | timestamptz, not null, default `now()` | |

### `core.user_apps`

| Column | Type | Notes |
|---|---|---|
| `user_id` | integer, PK, FK → `core.users.id` `ON DELETE CASCADE` | |
| `app` | text, PK | `'portfolio'`, `'workout'`, `'cards'`, `'media'`, `'tools'`, or `'mcp'` (the MCP grant, not an app) (`ck_user_apps_app`). |

### `core.revoked_tokens`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `jti` | text, unique, not null | ID of a revoked access or refresh JWT. |
| `expires_at` | timestamptz, not null | The token's own `exp`; after it the row is useless. |

### `core.mcp_tokens`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, indexed | Owner. |
| `label` | text, not null | 1–50 chars (`ck_mcp_tokens_label`). |
| `token_hash` | text, unique, not null | SHA-256 (hex) of the token. The token itself (`abm_` + 43 random URL-safe chars) is never stored. |
| `scopes` | jsonb, not null | App → `"read"` or `"write"` (write includes read), e.g. `{"media": "read"}`. |
| `created_at` | timestamptz, not null, default `now()` | |
| `expires_at` | timestamptz, not null | `created_at` + 30 days. |
| `last_used_at` | timestamptz, null | Set on every authenticated MCP request. |
| `revoked_at` | timestamptz, null | Set by Revoke; the row is kept. |

### Rules

- Logout revokes the request's access and refresh tokens. Refresh revokes the refresh token it consumed. A revoked token is rejected even before it expires.
- Rows past `expires_at` are deleted on every logout and refresh, so the table only holds tokens that are still live.
- **App access**: a user can use an app only with a `user_apps` row for it. A new account has none (access to 0 apps). Admins (`is_admin`) have every app without rows. `portfolio` is special: the portfolio is public, and the grant only allows creating, editing and deleting projects. The auth app is always open to any logged-in user.
- **MCP access**: a `user_apps` row with `app = 'mcp'` lets a user create MCP tokens; admins have it without a row. It is left alone when an admin sets the user's apps, and has its own admin route.
- **MCP tokens**: *active* means not revoked and not expired. At most 5 active tokens per user. A token's scopes can only name apps the user has a grant for and access levels the MCP has tools for (`core/mcp_catalog.py`). A request with a token acts with the token's scopes ∩ the user's **current** grants, and fails if the user no longer has MCP access; revocation and grant changes apply on the next request.
- No shadow `users` table in app schemas: apps FK to `core.users.id` and read pseudo/language from it.

## `portfolio`

The projects shown on `alanbignon.com`, written by hand by its editors. No user FK: there is only one portfolio, and only users with the `portfolio` app (or admins) write to it (`require_app("portfolio")`). Models in `backend/domains/portfolio/models.py`.

### `portfolio.projects`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `name` | text, not null | 1–100 chars, trimmed. Unique case-insensitively (`uq_projects_name_lower`, unique index on `lower(name)`). Not translated (a proper noun). |
| `description_fr` | text, not null | 1–1000 chars, trimmed. |
| `description_en` | text, not null | 1–1000 chars, trimmed. |
| `repo_url` | text, null | Source code link, any `https://` URL (GitHub, GitLab…), ≤ 300 chars. Empty → null. |
| `featured` | boolean, not null, default `false` | Visual highlight only, doesn't change the order. |
| `position` | integer, not null, default `0` | Manual order, lowest first, 0–10000 (`ck_projects_position` checks ≥ 0). |
| `created_at` | timestamptz, not null, default `now()` | |
| `updated_at` | timestamptz, not null, default `now()` | Set to `now()` on every update. |

### `portfolio.tags`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `name` | text, not null | 1–30 chars, trimmed. Unique case-insensitively (`uq_tags_name_lower`). Keeps the casing it was first typed with. |

### `portfolio.project_tags`

| Column | Type | Notes |
|---|---|---|
| `project_id` | integer, PK, FK → `portfolio.projects.id` `ON DELETE CASCADE` | |
| `tag_id` | integer, PK, FK → `portfolio.tags.id` `ON DELETE CASCADE` | |

### Rules

- Tags are free text, attached by name: a name matching an existing tag case-insensitively reuses it, any other creates a tag. Repeats within one project are dropped. At most 10 tags per project.
- A tag with no project left (after an update or a delete) is deleted in the same transaction, so `tags` only holds tags in use.
- Public order: `position` ascending, then newest (`id` descending) on ties. A project's tags are sorted case-insensitively.

## `workout`

Workout tracker (ported from `workout`). One shared catalog of exercises and equipments; everything else belongs to a user (`core.users.id`): logged workouts, templates and saved circuits. Workouts, templates and saved circuits share one shape: an ordered list of **entries**, each either one exercise with its sets, or a circuit (name, duration, rounds) holding exercises with their sets. Models in `backend/domains/workout/models.py`.

### Catalog

#### `workout.exercises`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `name` | text, not null | 1–100 chars, trimmed. Unique case-insensitively (`uq_exercises_name_lower`). Matched case-insensitively by imports. |
| `type` | text, not null | `strength` or `cardio` (`ck_exercises_type`). Only a label/filter: any set field can be used with either. |

#### `workout.exercise_muscles`

| Column | Type | Notes |
|---|---|---|
| `exercise_id` | integer, PK, FK → `workout.exercises.id` `ON DELETE CASCADE` | |
| `muscle` | text, PK | One of the 16 muscles of the body map (`ck_exercise_muscles_muscle`): Abdominals, Biceps, Calves, Chest, Forearms, Front shoulders, Glutes, Hamstrings, Lats, Lower back, Obliques, Quads, Rear shoulders, Traps, Traps middle, Triceps. |
| `intensity` | smallint, not null | 1–3 (`ck_exercise_muscles_intensity`). |

The muscle list is fixed in code (`domains/workout/muscles.py`), so there is no `muscles` table (workout had one, always holding exactly that list).

#### `workout.equipments` / `workout.exercise_equipments`

`equipments`: `id`, `name` (1–100 chars, trimmed, unique case-insensitively, `uq_equipments_name_lower`). `exercise_equipments`: `(exercise_id, equipment_id)` PK, both FKs `ON DELETE CASCADE` (deleting an equipment unlinks it from its exercises).

#### `workout.equipment_settings`

The settings of an equipment, recorded on each entry that ticks it (seat height, back angle, grip…; migration `0022`). At most 10 per equipment.

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `equipment_id` | integer, FK → `workout.equipments.id` `ON DELETE CASCADE`, not null | |
| `name` | text, not null | 1–50 chars, trimmed. Unique per equipment case-insensitively (`uq_equipment_settings_equipment_id_name_lower`). |
| `type` | text, not null | `text` or `number` (`ck_equipment_settings_type`). Can't change once a value exists. |
| `position` | integer, not null | The setting's place in its equipment's list. |

### Workouts

#### `workout.workouts`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, not null | |
| `status` | text, not null, default `completed` | `in_progress` (a live session) or `completed` (`ck_workouts_status`). |
| `date` | date, null | Null only while `in_progress`. |
| `duration_minutes` | integer, null | ≥ 1. Null only while `in_progress`. |
| `started_at` / `ended_at` | timestamptz, null | Set by live sessions only. |

Index `ix_workouts_user_id_date` on `(user_id, date)`. Partial unique index `uq_workouts_one_in_progress` on `user_id` where `status = 'in_progress'`: one live session per user.

#### `workout.workout_circuits`

`id`, `workout_id` (FK `ON DELETE CASCADE`), `name` (≤ 100, null), `duration_minutes` (1–1440, null), `rounds` (1–1000, null), `position` (integer, not null).

#### `workout.workout_exercises`

`id`, `workout_id` (FK `ON DELETE CASCADE`), `exercise_id` (FK → `workout.exercises.id`, **no cascade**: an exercise in use can't be deleted), `circuit_id` (FK → `workout_circuits.id` `ON DELETE CASCADE`, null = a top-level entry), `position` (integer: the entry's place among the workout's top-level entries, or the exercise's place inside its circuit).

#### `workout.workout_sets`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | Sets are ordered by `id`. |
| `workout_exercise_id` | integer, FK `ON DELETE CASCADE`, indexed | |
| `reps` | integer, null | 1–10000 |
| `weight_kg` | double, null | −1500–1500 (negative = assisted) |
| `duration_s` | integer, null | 1–86400 |
| `distance_m` | double, null | 0–100000 |
| `speed_kmh` | double, null | 0–500 |
| `difficulty` | double, null | 0–100 |

Every field is optional, so one set shape covers strength (reps × weight), cardio (duration, distance, speed) and anything in between.

#### `workout.workout_exercise_equipments`

The equipment used on an exercise entry (migration `0020`): `(workout_exercise_id, equipment_id)` PK, both FKs `ON DELETE CASCADE`. Zero, one or several per entry, each one of the entry's exercise's equipment (`exercise_equipments`); none = not specified. Migration `0021` backfilled the entries that existed before (workouts, templates and saved circuits, none ticked yet) with all of their exercise's equipment.

#### `workout.workout_exercise_settings`

The value of an equipment setting on an exercise entry (migration `0022`): `(workout_exercise_id, setting_id)` PK, both FKs `ON DELETE CASCADE` (`setting_id` → `equipment_settings.id`, indexed). `value_text` (≤ 100 chars, trimmed, not empty) or `value_number` (double, −1 000 000–1 000 000), exactly one set (`ck_workout_exercise_settings_value`), the one of the setting's type. The setting's equipment is ticked on the entry (checked by the API, not by a FK). No row = no value.

### Templates and saved circuits

Same shape as workouts, per user:
- `workout.templates` (`id`, `user_id` FK `ON DELETE CASCADE`, `name`), `template_circuits`, `template_exercises`, `template_sets`: the same columns as their `workout_*` counterparts, with `template_id`.
- `workout.saved_circuits` (`id`, `user_id`, `name`, `duration_minutes`, `rounds`): one reusable circuit; `saved_circuit_exercises` (`circuit_id`, `exercise_id`, `position`) and `saved_circuit_sets`.
- Entry equipment: `template_exercise_equipments` (`template_exercise_id`, `equipment_id`) and `saved_circuit_exercise_equipments` (`circuit_exercise_id`, `equipment_id`), like `workout_exercise_equipments`.
- Entry setting values: `template_exercise_settings` (`template_exercise_id`, `setting_id`, …) and `saved_circuit_exercise_settings` (`circuit_exercise_id`, `setting_id`, …), like `workout_exercise_settings`.

`name` is 1–100 chars, trimmed, unique per user case-insensitively (`uq_templates_user_id_name_lower`, `uq_saved_circuits_user_id_name_lower`).

### Rules

- **Scoping**: every route needs the `workout` app (grant or admin). Writes only ever touch the current user's rows; anyone else's workout, template, circuit or set is a 404.
- **Read-only sharing**: any workout user can read another workout user's completed workouts, stats and templates (not their saved circuits or live session), by passing `user_id`. A `user_id` who can't use workout is a 404.
- **Catalog**: shared by every workout user. Any workout user can add an exercise or equipment; only admins edit or delete them. An exercise used by a workout, template or saved circuit can't be deleted (409). An admin can instead **merge** it into another exercise: every `workout_exercises`, `template_exercises` and `saved_circuit_exercises` row pointing at it is repointed to the kept exercise (sets untouched), then it is deleted, in one transaction. The kept exercise's name, type and muscles don't change; it gains the merged exercise's equipment, so the moved entries keep theirs.
- **Entry equipment**: an entry's equipment must be among its exercise's (else 422). Taking an equipment off an exercise (admin edit) unticks it on that exercise's entries; deleting an equipment unticks it everywhere. Sets are untouched either way.
- **Equipment settings**: defined by whoever creates the equipment; afterwards only admins add, rename, reorder or delete them. A setting's type can't change once a value exists (409). An entry's values are for settings of the equipment ticked on it, of the setting's type (else 422). Unticking an equipment (in a live session, or by taking it off the exercise) drops its values; deleting a setting or its equipment deletes its values.
- **Live session**: starting one creates an `in_progress` workout (409 if one exists). From a template, or from a completed workout (your own or a workout user's you can read, "Repeat"): its top-level exercises are copied with their sets (planned, or the logged ones as the plan), equipment and setting values; circuits are copied with their exercises but no sets (the round counter starts at round 1). **Finish** keeps only the sets the user checked, then removes exercises left without sets and circuits left without exercises, and sets `ended_at`, `date` (the browser's local date, else `started_at`'s UTC date), `duration_minutes` (elapsed, rounded, at least 1) and `status = completed`. **Discard** deletes it.
- **Setting pre-fill**: in a live session, an equipment ticked on an entry (copied at the start, or ticked later) that has no value there yet takes the values of the user's latest completed entry of the same exercise with values for that equipment (latest date, then workout, then position). None → no values.
- **Volume** = Σ reps × weight over sets with both and weight > 0. **Estimated 1RM** = weight × (1 + reps / 30) (Epley). **Progression** has one line per exercise and equipment combination (entries with none ticked form their own line): weights on a machine and with dumbbells don't compare.
- **Import** matches exercises, each entry's equipment among its exercise's, and each setting value's setting among its equipment's, by name case-insensitively. A workout identical to one the user already has (same date, duration and entries with their equipment and setting values, including within the same file) is skipped, as is a template or saved circuit whose name the user already uses. An item naming an unknown exercise, an equipment its exercise doesn't have, or a setting its ticked equipment doesn't have (or of the wrong type) is skipped and reported.

## `cards`

Pokémon cards (ported from `pokemon_cards`). One shared catalog of every card and the print variants it comes in, imported from saved pokecardex HTML. Everything else belongs to a user: the collection (a quantity per owned print), decks and upgrade drafts, purchases, purchase lists (incoming orders), sale lists (cards up for sale) and share links. Combats are the one log shared between cards users. Models in `backend/domains/cards/models.py`, migrations `0007` (it also enables the `pg_trgm` extension) `0009` (purchase lists), `0010` (drops the old shopping lists) and `0011` (purchase list totals) and `0013` (sale lists). Image paths are relative to `CARDS_DATA_DIR` (architecture.md).

### `cards.card_catalog`

One card slot of a set. Reference data, written by the catalog import; only `name` can be corrected (admin).

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `name` | text, not null, indexed | English name. `Basic <X> Energy` is stored as the generic `X Energy`; prints in the dedicated `Energies` set keep a dated name (`Water Energy (2022) /104`). |
| `display_name` | text, not null, indexed | French name; equals `name` when the French page has none. |
| `series` | text, null | The source folder the set came from (`Scarlet & Violet`, `World Championships`, …): the Sets page grouping and the first segment of the set's image paths. A French label may come from the folder's `name.txt`. |
| `set_name` / `set_name_fr` | text, not null / null | Set titles. |
| `set_code` | text, not null, indexed | The set folder name (`SVI`, `MEW`). |
| `card_number` | text, not null | Number within the set, from the scan URL (`Energies`: position on the page). Not unique within a set. |
| `details` | json, null | TCGdex text, `{"en": {...}, "fr": {...}}`: HP, types, stage, evolveFrom, attacks, abilities, effect, weaknesses, resistances, retreat, illustrator, regulationMark. Plain text: TCGdex's HTML tags are removed. |
| `image_path` | text, not null, unique | English scan, e.g. `Scarlet & Violet/SVI/cards/001_sprigatito_standard_EN.jpg`; `__pending__/<set>/<slot>_<number>` until downloaded. Its thumbnail is the same path with `/thumbnails/` instead of `/cards/`. The identity collection export/import matches by. |
| `image_path_fr` | text, null | French scan. |
| `supertype` | text, null, indexed | `Pokémon` / `Trainer` / `Energy`, from the set's `rarity.txt`. |
| `source_url` | text, null | CDN URL of the English standard scan; also how the HTML import recognises a row whose number changed. |
| `rarity` | text, null, indexed | Raw value from `rarity.txt` (grouped into categories by the frontend). |
| `card_count` / `release_date` | integer / date, null | Set-level, copied on each card of the set. |
| `created_at` | timestamptz, default `now()` | |

GIN trigram index `ix_card_catalog_stripped_name_trgm` on `name` without `’ ' . :`, for the leading-wildcard name search. Logos and symbols have no column: `<series>/<set_code>/<set_code>_logo_EN.png` / `_logo_FR.png` / `_symbol.png`.

### `cards.card_catalog_variants`

A print a catalog card comes in: `standard` always, plus `reverse`, the ball patterns (`reverse_pokeball` … `reverse_masterball`) and special prints (stamps, staff, holo finishes, …). The full list and display order is `domains/cards/variant_order.py` (unknown types sort last).

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `card_catalog_id` | integer, FK → `card_catalog.id` `ON DELETE CASCADE` | |
| `variant_type` | text, not null | Unique with `card_catalog_id`. |
| `source_url_en` / `source_url_fr` | text, null | Scan URLs from the English / French page. Only the HTML import writes them (the metadata file doesn't carry them). |
| `image_path_us` / `image_path_fr` | text, null | Downloaded scans. Always null for `standard` (its scans are on `card_catalog`). |
| `no_scan` | boolean, not null, default false | The CDN redirected every scan URL of this print elsewhere (it has no scan of its own, e.g. a print shown with the standard scan): the downloads skip it. Never true for `standard`. |

### `cards.cards`, `cards.card_variant_quantities`

A catalog card in a user's collection (unique `(user_id, catalog_id)`), and how many copies of each print they own (unique `(card_id, variant_type)`, `quantity ≥ 1`).

| Column | Type | Notes |
|---|---|---|
| `cards.id` | integer, PK | |
| `cards.user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE` | |
| `cards.catalog_id` | integer, FK → `card_catalog.id` | |
| `card_variant_quantities.card_id` | integer, FK → `cards.id` `ON DELETE CASCADE`, indexed | |
| `card_variant_quantities.variant_type` | text, not null | Must be one of the card's catalog variants. |
| `card_variant_quantities.quantity` | integer, not null | ≥ 1; a print going to 0 deletes its row. |
| `created_at` | timestamptz, default `now()` | Both tables. |

### `cards.collection_history`

Audit log of ownership changes, one row per (card, print) change, never edited or deleted. Indexed on `(user_id, created_at)`.

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE` | |
| `catalog_id` | integer, FK → `card_catalog.id` | |
| `variant_type` | text, not null, default `standard` | |
| `action` | text, not null | `added` / `increased` / `decreased` / `removed`. An unchanged quantity logs nothing. |
| `source` | text, not null | `manual` / `import` / `purchase` (a purchase list marked received) / `sale` (a sale list marked sold). |
| `old_quantity` / `new_quantity` | integer, null | Null for `added` / `removed` respectively. |
| `created_at` | timestamptz, default `now()` | |

### `cards.decks`, `cards.deck_cards`, `cards.deck_history`

| Column | Type | Notes |
|---|---|---|
| `decks.id` | integer, PK | |
| `decks.user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE` | Name unique per owner. |
| `decks.name` / `decks.description` | text, not null / null | |
| `decks.deck_type` | text, not null, default `normal` | `normal` or `phantom` (a want-list); set at creation only. |
| `decks.has_wdc_cards` | boolean, default false | Display tag: some card is from a `World Championships` set. Recomputed after every card change. |
| `deck_cards.deck_id` | integer, FK → `decks.id` `ON DELETE CASCADE` | |
| `deck_cards.card_id` | integer, null, FK → `cards.id` `ON DELETE CASCADE`, indexed | Normal decks: the owned copy. |
| `deck_cards.catalog_id` | integer, null, FK → `card_catalog.id` | Phantom decks: the catalog card (may be owned 0 times). Exactly one of `card_id` / `catalog_id` is set. |
| `deck_cards.variant_type` | text, not null, default `standard` | The print allocated. Unique per `(deck_id, card_id, variant_type)` and `(deck_id, catalog_id, variant_type)` (partial indexes). |
| `deck_cards.quantity_in_deck` | integer, not null | ≥ 1 (wanted count for phantom rows). |
| `deck_cards.poster_slot` | smallint, null | 0–2 for the deck's up to 3 poster cards; unique per deck. Freed with its row. |
| `deck_history` | | `deck_id` (`ON DELETE CASCADE`), `action` (`created`, `renamed`, `description_changed`, `copied`, `card_added`, `card_quantity_changed`, `card_removed`), `detail`, `old_value`, `new_value`, `variant_type`, `created_at`. |

### `cards.deck_upgrade_drafts`, `cards.deck_upgrade_draft_cards`

A named "what if" diff against a normal deck (unique name per deck, `ON DELETE CASCADE` with it, deleted once applied), and its lines: `(draft_id, catalog_id, variant_type)` unique, `quantity_delta` a nonzero signed change on the deck's current quantity of that print. `updated_at` moves on every change.

### `cards.combats`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `deck_a_id` / `deck_b_id` | integer, null, FK → `decks.id` `ON DELETE SET NULL` | Any user's normal decks, may be the same. |
| `player_a_id` / `player_b_id` | integer, FK → `core.users.id` `ON DELETE CASCADE` | Need not own the deck, may be the same. |
| `winner` | text, not null | `a` or `b`. |
| `loser_score` | integer, not null | Prizes the loser still had, 1–6. |
| `played_at` | timestamptz, not null | Date only (midnight UTC); the list order. |
| `deck_a_snapshot` / `deck_b_snapshot` | json, not null | Each side's card list when the deck was set, English values: `[{card_id, variant_type, quantity_in_deck, name, set_name, image_path, supertype}]` (`card_id` is the owned card then; meaningless after an import). |
| `deck_a_name_snapshot` / `deck_b_name_snapshot` | text, not null | The deck names then, shown once the deck is deleted (while it exists, its current name is shown). |
| `created_at` | timestamptz, default `now()` | |

### `cards.purchases`

"What I Paid": `user_id` (`ON DELETE CASCADE`, indexed), `product_name`, `price` numeric(10,2) ≥ 0 (the entry's total, one currency), `quantity` ≥ 1 (informational), `purchased_at` (date only), `source` and `description` (free text, null), `sets` text[] of set codes (default `{}`, not FKs), `created_at`.

### `cards.set_shares`

A public read-only link to one set of a user's collection: `user_id` (`ON DELETE CASCADE`, indexed), `set_code`, `token` (unique, `secrets.token_urlsafe(24)`), `expires_at`, `revoked_at` (null until revoked), `created_at`. Active = not revoked and not expired. Ownership is recomputed on each read.

### `cards.purchase_lists`, `cards.purchase_list_cards`

A bought order not yet arrived ("Liste d'achat"), created empty or one per imported Cardmarket order, and its cards.

| Column | Type | Notes |
|---|---|---|
| `purchase_lists.id` | integer, PK | |
| `purchase_lists.user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, indexed | |
| `purchase_lists.name` | text, not null | Unique per owner. |
| `purchase_lists.price` | numeric(10,2), null | The order's total as entered (≥ 0; always set by an import, optional on a manual create). Not a What I Paid entry. |
| `purchase_lists.received_at` | timestamptz, null | Null while incoming; set by Mark received, after which the list is read-only. |
| `purchase_lists.created_at` / `updated_at` | timestamptz, default `now()` | `updated_at` moves on every change, also of its cards. |
| `purchase_list_cards.id` | integer, PK | |
| `purchase_list_cards.purchase_list_id` | integer, FK → `purchase_lists.id` `ON DELETE CASCADE`, indexed | |
| `purchase_list_cards.catalog_id` | integer, FK → `card_catalog.id` | |
| `purchase_list_cards.variant_type` | text, not null, default `standard` | A print the catalog card comes in. Unique per `(purchase_list_id, catalog_id, variant_type)`. |
| `purchase_list_cards.quantity` | integer, not null | ≥ 1. |
| `purchase_list_cards.created_at` | timestamptz, default `now()` | |

### `cards.sale_lists`, `cards.sale_list_cards`

Cards the user is selling ("Liste des ventes"), in named lists created empty, their cards added by hand from the collection.

| Column | Type | Notes |
|---|---|---|
| `sale_lists.id` | integer, PK | |
| `sale_lists.user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, indexed | |
| `sale_lists.name` | text, not null | Unique per owner. |
| `sale_lists.sold_at` | timestamptz, null | Null while on sale; set by Mark sold, after which the list is read-only. |
| `sale_lists.created_at` / `updated_at` | timestamptz, default `now()` | `updated_at` moves on every change, also of its cards. |
| `sale_list_cards.id` | integer, PK | |
| `sale_list_cards.sale_list_id` | integer, FK → `sale_lists.id` `ON DELETE CASCADE`, indexed | |
| `sale_list_cards.catalog_id` | integer, FK → `card_catalog.id` | |
| `sale_list_cards.variant_type` | text, not null, default `standard` | A print the user owns. Unique per `(sale_list_id, catalog_id, variant_type)`. |
| `sale_list_cards.quantity` | integer, not null | ≥ 1. |
| `sale_list_cards.created_at` | timestamptz, default `now()` | |

### Rules

- **Scoping**: every route needs the `cards` app (grant or admin), except the public share routes. Collection, decks, drafts, purchases, purchase lists, sale lists and shares only see the current user's rows (anyone else's is a 404). The catalog is shared. Combats are shared between cards users, and their deck pickers list every cards user's normal decks. Catalog administration (import, refresh, name fix) needs `core.users.is_admin`.
- **Totals**: owned = Σ the card's variant quantities; allocated = Σ `quantity_in_deck` over normal decks; available = owned − allocated (also per print). On sale = Σ `quantity` over the user's sale lists not sold, per print. Phantom rows never count as allocated. Computed in grouped queries over a whole page of cards (no per-card query).
- **Deck building** (normal decks): ≤ 60 cards, ≤ 4 copies per card over its prints except Basic Energy (recognised by name), allocated ≤ owned − on sale per print. The first two are checked when a change raises them. A card in a deck or on sale can't be deleted, and a print's quantity can't go below what decks use plus what is on sale (also on a collection import). Phantom decks skip all three limits; their owned/available counts are computed live per print. Deck names are unique per owner and the type is fixed at creation (a copy keeps it).
- **Drafts**: normal decks only. A line is a nonzero signed change to one (catalog card, print); its result (deck quantity of that print + delta) stays within 0–4 (Basic Energy unlimited). A pasted decklist diffs per print against every print the deck holds (a plain line is the standard print; a print the deck holds but the list doesn't name is removed). Every proposed addition keeps one owned copy back for the binder (shown `available`, `can_apply`, apply, the `reserve_singles` export). Applying re-checks every rule against the deck as it is, all or nothing, logs each change and deletes the draft. The combined export pools demand per print over the drafts before comparing with owned copies.
- **Deleting decks**: a deck's cards, history and drafts go with it; combats keep their snapshots (`deck_*_id` set to null). Only the collection's delete-all also deletes the combats.
- **Combats**: decks are any cards user's normal decks (the same one twice is fine), players any cards users (not necessarily the owners). A side's snapshot and deck name are taken when its deck is set, at creation or when an edit changes that side's deck; an edit leaving it unchanged keeps the snapshot. A side whose deck was deleted can stay without one. Any cards user may edit or delete any combat. Delete-all removes the combats the user played (either side); for an admin, every combat. Import matches players by email and decks by name + owner email among cards users (the oldest deck of that name when the file has no email); a side whose deck isn't found keeps its snapshot with no deck. Snapshot cards with an `image_path` missing from the catalog are relinked to a current catalog card on import (features.md). `played_at` / `purchased_at` are stored at midnight UTC of the given day (a datetime keeps its UTC date).
- **Shares**: active = not revoked and not expired; the public routes answer an unknown, expired or revoked token with the same 404. They only expose the shared set (English values, ownership recomputed per read, nothing about the owner), and their image route only serves scans and thumbnails of that set's cards and prints, plus its logo and symbol, inside `CARDS_DATA_DIR`, uncached. Revoking keeps the row.
- **Purchase lists**:
  - *Create*: an empty list (name unique per owner) with an optional total, its cards added by hand.
  - *Import*: a Cardmarket order's article table, saved as HTML (the `<tr data-article-id>` rows). Each row gives a quantity, a card matched by the set code and number in its name (`Gyarados ex (SVI 045)` → `SVI` / `45`, padding and case ignored), a print (the reverse extra, `Reverse Holo` on the English site and `Reverse` on the French one → `reverse`, else `standard`) and a unit price. A row linking to a set's Cardmarket Additionals expansion (`…/Black-Bolt-Additionals/Victini-V1-xBLK012`, labelled `Victini (xBLK 012)`) is that set's card (the `x` dropped) in the print its version names (see "Cardmarket Additionals" below). Repeated lines add up. A row with no catalog match, or a print the card doesn't come in, is left out and reported once in the import result. An import matching nothing is refused. The list's `price` is the total entered (pre-filled with Σ quantity × unit price; shipping isn't in the table).
  - *Incoming* copies of a (catalog card, print) = Σ `quantity` over the user's lists not received. The missing views (set page missing filter, missing text exports, `/missing` intervals) count them as owned unless told not to (`include_incoming=false`); set completion (`/catalog/sets`, a card or print with incoming copies counts as owned) only when asked (`include_incoming=true`, which the Sets page sends while its toggle is on). The collection and decks never count them.
  - *Deck copies* of a print = Σ `quantity_in_deck` over the user's normal decks (phantom decks hold none). Set completion (`/catalog/sets`) and the missing views leave them out when asked (`exclude_deck_allocated=true`, which the Sets pages and missing exports send unless "Count cards in decks as owned" is on): a print then needs copies left outside decks.
  - *Editing* (incoming lists only): a line's quantity (≥ 1) or print (one the card comes in; merged into an existing line of that print), removing a line, adding a card by hand (onto an existing line of that print). The total is never changed by these edits.
  - *Mark received*: every line is added on top of the collection (like `POST /collection`), logged with source `purchase`, and `received_at` is set, all in one transaction. A received list can't be edited or received again; it stays as history until deleted.
- **Sale lists**:
  - *Create*: an empty list (name unique per owner), its cards added by hand from the collection.
  - *Cap*: copies of a print on all the user's unsold lists ≤ owned − in normal decks. Checked when a line is added or raised; the collection, decks and drafts in turn can't eat into copies on sale (see Deck building). Copies on sale still count as owned everywhere (collection, completion, missing views, decks' owned counts).
  - *Editing* (unsold lists only): a line's quantity (≥ 1) or print (one the user owns; merged into an existing line of that print), removing a line, adding a card (onto an existing line of that print).
  - *Merge* (unsold lists only, into another unsold list of the same owner): every line goes onto the target (onto its line of that print, quantities added up), then the source list is deleted, in one transaction. The copies on sale don't change, so the cap isn't checked.
  - *Mark sold*: every line is taken off the collection (a print left at 0 is removed, a card left without prints deleted), logged with source `sale`, and `sold_at` is set, all in one transaction. A sold list can't be edited or sold again; it stays as history until deleted.
  - The collection's delete-all also deletes the unsold lists; sold ones stay.
- **Cardmarket Additionals**: Cardmarket sells some reverses as their own products, in a `<Set>: Additionals` expansion told apart by version (`V1`, `V2`; in text lists `(V.1) (<Set>: Additionals)`). Most ball sets (Prismatic Evolutions, Black Bolt, White Flare): V1 → `reverse_pokeball` (also when unversioned: a trainer's only ball), V2 → `reverse_masterball`. Ascended Heroes, where each card has `reverse` and at most one ball: V1 → `reverse`, V2 → that ball, whichever it is; a card with no ball there (most trainers and energies) has no Additionals product, its reverse being a plain `(Ascended Heroes)` line (exported in the reverse list, set by hand). A version naming a print the card doesn't come in falls back to `standard` in a pasted list, and is reported unmatched in an order import. Pastes (new deck, deck paste, draft paste) keep each line's print, and Cardmarket exports (deck, drafts, set missing filtered on a print) render it: those prints always name the Additionals expansion, and the version unless the Poké Ball reverse is the card's only Additionals product (no Master Ball print, outside Ascended Heroes: most trainers and energies), which Cardmarket sells unversioned. A card reprinted in one set with several artworks can be one product per artwork, versioned in the main expansion and its Additionals alike (Prismatic Evolutions' Black Belt's Training 96–99: V.1–V.4, the Additionals product being the Poké Ball reverse): exports always name that version and expansion, and a pasted or imported version picks the artwork. In Scarlet & Violet and Paldea Evolved, Cardmarket sells a card's special prints (stamps, cosmos holo…) as more versions of it in the main expansion, so a card with any print besides `standard` and `reverse` exports its standard and reverse as `(V.1) (<Set>)`, except Judge (SVI 176), Jet Energy (PAL 190) and Luminous Energy (PAL 191), which Cardmarket sells unversioned. Rules in `domains/cards/decklists.py` (`additionals_print`, `additionals_version`, `_ARTWORK_VERSIONS`, `_SPECIAL_PRINTS_AS_VERSIONS_SETS`, `_UNVERSIONED_CARDS`).
- **Catalog refresh and imports** (admin, one job at a time):
  - *HTML import*: a source slot matches an existing card by its English standard scan URL (CDN query string ignored), else by `(set_code, card_number)` unless that card was saved with another scan URL (a stale number its own slot repairs). Every field is rewritten from the source and prints are added (their scan URLs updated). A matched card's prints the source no longer shows (other than `standard`) are deleted with every use of them: owned copies (a card left without any is deleted, its deck lines with it), deck and draft lines, purchase and sale list lines and collection history; their scan files are deleted after the commit. Cards no longer in the source are kept. A new card gets `image_path` `__pending__/<set_code>/<cdn slot>_<number>`; a card whose number is corrected keeps its id and scans (a placeholder follows the number). When a print's recorded scan URL (EN or FR) changes, query included (e.g. `?class=md` → `?class=hd`), both its scans are reset to download again: for `standard` the card's `image_path` goes back to a placeholder and `image_path_fr` to null, for another print its two paths to null and `no_scan` to false. A URL appearing or disappearing doesn't count, except that a URL appearing clears `no_scan`. All sets in one transaction.
  - *Scan downloads* fetch every recorded URL whose scan isn't saved yet, English and French alone (a French URL is fetched even when the English scan is there): a pending standard `image_path`, a null `image_path_fr`, a print's null path. A print marked `no_scan` (`standard` included, for its French scan) is skipped, except a pending English standard scan. Saved as `<series>/<set_code>/cards/<number>_<slug of name>_<variant>_<EN|FR>.jpg` (World Championships: `<cdn slot>_` in front). A failed download stays missing for the next run, except that a print whose every URL tried in a run the CDN answers with a redirect (how it answers a scan it doesn't have) is marked `no_scan`; an HTML import that sees a URL appear or change, and deleting the print's scans, clear it. An `Energies` or World Championships card with no English scan (the CDN redirects it to the French one) takes its French one as `image_path`. A download overwrites a file already at that name, and removes the thumbnail of a scan it saves, so the scan gets a new one. Thumbnails (every downloaded scan, standard or another print, EN and FR, 300 px wide, at the scan's path with `/thumbnails/` instead of `/cards/`) are made when missing, never overwritten; each scan saved during scan downloads is thumbnailed right away.
  - *TCGdex details* are only fetched for cards without any, never for World Championships, `Energies` or promo sets; a card's set must match exactly one TCGdex set by name and its number one card, and the fetched card must name that set and number, or nothing is written. The HTML tags TCGdex leaves in some texts are removed (an energy keeps its translated word), also from details already stored.
  - *Metadata import*: merges by `(set_code, card_number)`, keeping ids (so collections, decks and drafts keep their cards); cards and prints missing from the file are kept; all or nothing. Refused: duplicates in the file, unknown prints, an image path belonging to another card, a pair matching several existing cards. A file without `display_name` keeps the French names stored (new cards get the English one).
  - *Images import* never overwrites a file, and only fills pending or missing scan paths whose file is now present under the name the downloader would have used.
  - *Images delete* removes the selected files and resets every print with a deleted scan (EN or FR) like a changed scan URL does (standard: `image_path` back to its placeholder, `image_path_fr` null; another print: both null, `no_scan` false), so scan downloads fetch both its scans again and the thumbnails are remade. Refused while another catalog job runs.
- **Logging**: every ownership change writes `collection_history`, every deck change `deck_history`, in the same transaction.
- **Collection**: adding puts copies on top of what's owned (one `cards` row per catalog card and user, created on the first copy); an edit sets one print's quantity (only a print of the catalog card, never below that print's copies in decks); a print at 0 is deleted, and the card with its last print. A card in a deck can't be deleted. An import matches by `image_path` and replaces each listed print's quantity (unlisted prints kept, never below what decks use), all or nothing. Delete-all removes the user's cards and decks plus every combat that used one of those decks (even with another player's deck on the other side), logging each print as removed first.
- **Language**: display responses use `display_name`, `set_name_fr` and `image_path_fr` for French users (`core.users.language`) when set; exports and share pages always use the English values.
- Deleting an account deletes all its cards data and the combats it played.

## `media`

Books, films, series and webtoons (ported from `media`). Metadata lives once in a shared catalog (`media_items`), whoever added it. Everything personal (status, rating, notes, ownership of books, progress) is in a per-user `library_entries` row, and each film, book, episode or day of chapters finished is a `viewings` row. Models in `backend/domains/media/models.py`. Enum types (`media.media_type`, `media.media_source`, `media.entry_status`) live in the schema too.

### `media.media_items`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `type` | enum `book` / `film` / `series` / `webtoon` | `webtoon` added in migration `0024`. |
| `title` | text, not null | English title, or the source's default when it has no English one: TMDB `en-US`, the Google Books edition's own title (in the edition's language), AniList's English title (romaji when there is none), or as typed for `manual`. |
| `title_fr` | text, null | French title when the source has one: TMDB `fr-FR` (the original title when TMDB has no translation). Null for books (a Google Books volume is one edition in one language, its title is `title`), webtoons (AniList has no French titles) and `manual`. |
| `original_title` | text, null | When it differs from `title`: TMDB's original title, AniList's native one (e.g. Korean). |
| `year` | smallint, null | Publication / release / first air year. |
| `creators` | text, null | Author(s), director(s) or creator(s), as one comma-separated display string. |
| `genres` | text[], not null, default `{}` | TMDB genre names (English), or up to 5 parts of the Google Books categories (BISAC paths split on `/`, "General" and repeats dropped). |
| `synopsis` | text, null | English (TMDB `en-US`, AniList), or the Google Books edition's description, in the edition's language. Google Books' and AniList's HTML is stripped to plain text. |
| `synopsis_fr` | text, null | TMDB `fr-FR`; null for books, webtoons and manual items. |
| `runtime_minutes` | smallint, null | Films only. |
| `isbn` | text, null | Books only (ISBN-13 preferred). |
| `season_episode_counts` | smallint[], null | Series only; index 0 = season 1. Specials and trailing announced seasons with 0 episodes are left out. Null for manual series. |
| `chapter_count` | smallint, null | Webtoons only: total chapters, when AniList knows it (only once the webtoon is finished). Migration `0024`. |
| `source` | enum `tmdb` / `googlebooks` / `anilist` / `manual` | `anilist` (webtoons) added in migration `0024`. `googlebooks` replaced `openlibrary` (migration `0017`, which turned the existing Open Library books into `manual` items). |
| `external_id` | text, null | TMDB id (`603`), Google Books volume id (`zyTCAlFPjgYC`) or AniList media id (`85143`); null for `manual`. |
| `created_by_user_id` | integer, FK → `core.users.id`, not null | Who first added it. |
| `created_at` / `updated_at` | timestamptz, not null, default `now()` | `updated_at` set on every update. |

Partial unique index `uq_media_items_source_external_id` on `(source, external_id)` where `external_id` is not null: adding the same TMDB, Google Books or AniList item twice reuses the row. Two editions of a book (e.g. English and French) are two Google Books volumes, so two rows. Books have **no page count**: book progress is status only.

### `media.covers`

Cover image downloaded once when an item is added, kept in Postgres so the database backup includes it (see decisions.md). A user who has the item can replace it (upload or URL); the item's `updated_at` is bumped so the cached cover URL changes.

| Column | Type | Notes |
|---|---|---|
| `media_item_id` | integer, PK, FK → `media.media_items.id` `ON DELETE CASCADE` | |
| `content_type` | text, not null | e.g. `image/jpeg`. |
| `data` | bytea, not null | ≤ 2 MB (bigger downloads are not stored). |

No row = the frontend draws a generated placeholder.

### `media.library_entries`

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id`, not null | |
| `media_item_id` | integer, FK → `media.media_items.id`, not null | |
| `status` | enum `want` / `in_progress` / `done` / `dropped`, not null, default `want` | |
| `rating` | smallint, null | 1–10 = 0.5–5 stars (`ck_library_entries_rating`); null = unrated. |
| `notes` | text, null | Trimmed; blank → null. |
| `owned` | boolean, not null, default false | Books only (a paper copy; no formats): always false for films, series and webtoons. Independent of `status`. Replaced `owned_formats` in migration `0015` (a book with any format became owned, films' and series' formats were dropped). |
| `run` | smallint, not null, default 1 | Series and webtoons: which time through it. The progress is about this run's viewings. Migration `0026`. |
| `added_at` / `updated_at` | timestamptz, not null, default `now()` | |

| `series_id` | integer, FK → `media.book_series.id` `ON DELETE SET NULL`, null, indexed | Books only; the series must be the entry owner's. |
| `series_volume` | smallint, null | Volume number in the series, 0–9999; null = unnumbered. |

Unique `(user_id, media_item_id)` (`uq_library_entries_user_id`).

### `media.book_series`

A user's own grouping of books (One Piece, Dune…); the volumes are their library entries. Per user, not in the shared catalog: the book sources have no reliable series data.

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id`, not null | |
| `name` | text, not null | Trimmed, 1–200 chars. |
| `created_at` | timestamptz, not null, default `now()` | |

Unique index `uq_book_series_user_id_name` on `(user_id, lower(name))`.

### `media.viewings`

Something finished on a day: a film, a book, one episode, or a webtoon's chapters up to one. One date, never a start date. Replaced `reading_sessions` and the `current_season` / `current_episode` / `current_chapter` columns in migration `0026`: a finished read keeps its finish date (a start date alone is dropped), the episodes up to the current one are kept undated, and the finish date of a series goes on its last episode.

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `library_entry_id` | integer, FK → `media.library_entries.id` `ON DELETE CASCADE`, indexed | |
| `viewed_on` | date, null | null = seen, but when is unknown. |
| `run` | smallint, not null, default 1 | The entry's `run` it belongs to (series and webtoons). |
| `season` / `episode` | smallint, null | Series only, both or neither (`ck_viewings_episode`). |
| `chapter` | smallint, null | Webtoons only: the last chapter read that day; the day's first one follows the previous row's. Never with an episode (`ck_viewings_one_kind`). |

A series or webtoon row with neither episode nor chapter is the whole of it, finished without its parts being known.

### Rules

- **Scoping**: every route needs the `media` app (grant or admin). Library routes only see the current user's entries; anyone else's entry is a 404. The catalog and covers are shared by every media user.
- **The status follows the viewings**: a film or book with a date is `done` (a book being read stays `in_progress` when an earlier date is added). A series or webtoon is `in_progress` once something of it is seen, and `done` by itself when every known episode or chapter is seen; with an unknown total it is finished by hand. A dropped one stays dropped.
- **Start** (from `want`, `done` or `dropped`; refused when already `in_progress`): status → `in_progress`, no date. Starting a `done` series or webtoon again is a new `run`: progress restarts from nothing, the earlier dates stay.
- **Finish** (from any status but `done`): status → `done`. A film or book gets a viewing today. A series or webtoon gets everything left of the run, today. **Finish, date unknown** (`undated`): the same without a date.
- **Drop** (from `want` or `in_progress`): status → `dropped`. Dropping a new run in which nothing was seen goes back to `done` and the previous run.
- **Next episode** = the first unseen one of the run, rolling to the next season when the season's count is known. None left: refused (409), and the app offers Finish. **+1 episode** adds it with today's date.
- **Episodes**: not past the season's episode count when the catalog knows it (422 "Season 2 has 10 episodes"). A season past the known ones is open (a new season may have aired since the add). One already seen in the run is left as it is.
- **Chapters**: one row per reading day; reading more the same day extends that day's row. A chapter at or before the current one is refused (409).
- **Removing a viewing**: the last one of a first run puts the entry back to `want`. A webtoon day removed gives its chapters to the next one.
- Refused transitions are 409. Changing a viewing's date never changes the status.
- **Initial status** on add goes through the same transitions from `want` (adding as Done records it finished today, or on an unknown date with `undated`).
- **Dates**: none after tomorrow (422; tomorrow passes because the server's UTC date can be a day behind the reader's). Unknown ones sort after the others and don't count for `last_viewed_on`.
- **Series**: books only, and only the user's own (anyone else's id is a 404). Deleting a series detaches its volumes. **Mark** applies to the series' volumes in the range (`from_volume`–`to_volume`, inclusive; a range leaves unnumbered ones out; none = all): `read` finishes undated each that isn't `done`; `owned` sets ownership. Series counts: `volumes` = entries, `read` = `done` ones, `owned` = owned ones; `cover_item` = the lowest-numbered volume with a cover, else the lowest-numbered one.
- **Series progress** = the run's episodes seen, over the sum of all seasons; only when every season's count is known.
- **+1 chapter** (webtoons): the current chapter + 1, today. Never refused at the known total (a webtoon may go on, and AniList's count can lag). **Webtoon progress** = the last chapter read in the run (capped at the total) over `chapter_count`, only when the total is known.
- **Displayed title** = `title_fr` for French viewers when set, else `title` (same for synopses). Text search matches `title`, `title_fr`, `original_title` and `creators`; the title sort uses the title in the user's saved language (`core.users.language`).
- "Today" is the server's date (UTC in the containers).
- Removing an entry deletes its viewings but keeps the catalog row and its cover.
- **Editing a book's details** (from an entry): title, creators, year, ISBN, genres and synopsis are written to the shared `media_items` row (for everyone who has it), `source` and `external_id` unchanged. Nothing re-fetches a catalog row after it is added, so the edit sticks. Books only.
- **Changing a cover** (from an entry): replaces the shared `media.covers` row (one cover per item, for everyone who has it) and bumps `media_items.updated_at`. Raster images only (JPEG, PNG, WebP, GIF, AVIF), ≤ 2 MB; a URL must resolve to public addresses only, redirects included.
- **Ownership**: only books can be owned (`owned` true on a film, series or webtoon is a 422).
- **Shelves**: `books` = type `book`, `videos` = types `film` and `series`, `webtoons` = type `webtoon`.
- **Journal**: one line per entry and day inside the period (a month, or a whole year), with that day's episodes or chapters, newest first. `finished` marks a film or book, or the day a series or webtoon run ended. Unknown dates don't appear.

## `tools`

The paint mixer's data (features.md "Tools", `/paint`), Transfer's (`/transfer`) and the room planner's (`/rooms`). The PDF tools keep nothing. Models in `backend/domains/tools/models.py`.

### `tools.paints`

A user's base paints, the colours the mixer combines.

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, indexed | |
| `name` | text, not null | Trimmed, 1–40 chars. Unique per user, case-insensitively (`uq_paints_user_id_name`). |
| `color` | text, not null | `#rrggbb`, lowercase (`ck_paints_color`). |
| `in_search` | boolean, not null, default true | Used by the search. |
| `position` | smallint, not null | Display order: a new paint goes last. |
| `created_at` | timestamptz, not null, default `now()` | |

### `tools.paint_recipes`

A saved mix. The drops keep each paint's name and colour as they were when saved, so editing or deleting a paint never changes a recipe.

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, indexed | |
| `name` | text, not null | Trimmed, 1–100 chars. Not unique. |
| `target` | text, not null | The colour picked, `#rrggbb` (`ck_paint_recipes_target`). |
| `result` | text, not null | The simulated mix, `#rrggbb` (`ck_paint_recipes_result`). |
| `distance` | real, not null | OKLab distance ×100 between target and result, ≥ 0 (`ck_paint_recipes_distance`). |
| `drops` | jsonb, not null | `[{"name": "Yellow", "color": "#f5c400", "drops": 3}, …]`: 1–6 paints, 1–5 drops each, names unique. |
| `created_at` | timestamptz, not null, default `now()` | |

### `tools.transfer_files`

A file sent to the user's own devices. The bytes are on disk, in `TOOLS_DATA_DIR` (architecture.md "Environments"); the row is what the API lists.

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, indexed | |
| `name` | text, not null | The uploaded file's name, without any path, control characters removed, 1–255 chars. Not unique. |
| `size` | bigint, not null | Bytes, 1 to 500 MB (`ck_transfer_files_size`). |
| `content_type` | text, not null | As the browser sent it, `application/octet-stream` when missing. Only informative (icon); never trusted when serving. |
| `storage_key` | uuid, not null, unique | The file's name on disk: `transfer/<user_id>/<storage_key>`. |
| `created_at` | timestamptz, not null, default `now()` | |

### `tools.transfer_snippets`

A text or link sent to the user's own devices.

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, indexed | |
| `text` | text, not null | 1–20,000 chars, kept as typed (not trimmed inside; only blank text is refused). |
| `created_at` | timestamptz, not null, default `now()` | |

### `tools.rooms`

A room of the room planner. Lengths are in cm, in plan coordinates: x to the right, y "down" the plan (depth), z up.

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, indexed | |
| `name` | text, not null | Trimmed, 1–100 chars. Not unique. |
| `height` | double, not null | Ceiling height, 50–1000 (`ck_rooms_height`). One height for the whole room. |
| `rects` | jsonb, not null | The floor, as the union of 1–50 rectangles: `[{"x": 0, "y": 0, "w": 400, "d": 350}, …]`. `x`, `y` from −10,000 to 10,000; `w`, `d` 20–10,000. They may overlap or touch. |
| `openings` | jsonb, not null, default `[]` | 0–50 doors and windows in the walls, shared by every layout, see "Room planner openings" below. |
| `created_at` | timestamptz, not null, default `now()` | |
| `updated_at` | timestamptz, not null, default `now()` | Also set when one of its layouts is added, changed or deleted: the list of rooms is sorted on it. |

### `tools.room_layouts`

One named arrangement of furniture in a room ("Now", "Desk by the window"…).

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `room_id` | integer, FK → `tools.rooms.id` `ON DELETE CASCADE`, indexed | |
| `name` | text, not null | Trimmed, 1–100 chars. Not unique. |
| `items` | jsonb, not null | 0–500 placed pieces, see "Room planner items" below. |
| `created_at` | timestamptz, not null, default `now()` | Layouts are listed in creation order. |
| `updated_at` | timestamptz, not null, default `now()` | |

### `tools.furniture`

A custom piece in the user's furniture catalogue, built from boxes (an L-shaped desk, a bed with its headboard).

| Column | Type | Notes |
|---|---|---|
| `id` | integer, PK | |
| `user_id` | integer, FK → `core.users.id` `ON DELETE CASCADE`, indexed | |
| `name` | text, not null | Trimmed, 1–100 chars. Not unique. Listed by name, case-insensitively. |
| `boxes` | jsonb, not null | 1–50 boxes, see below. |
| `created_at` | timestamptz, not null, default `now()` | |
| `updated_at` | timestamptz, not null, default `now()` | |

**Room planner openings** (`rooms.openings`), one per door or window:

```json
[{"kind": "door", "vertical": false, "c": 0, "n": -1, "at": 50, "w": 80, "opens": "in", "hinge": "left"},
 {"kind": "window", "vertical": true, "c": 0, "n": -1, "at": 100, "w": 120, "sill": 90, "h": 120}]
```

- The walls aren't stored (they are the outline of `rects`), so an opening keeps the line of its wall: `vertical` true, the wall is at x = `c` and the opening starts at y = `at`; false, at y = `c` from x = `at`. `n` (−1 or 1) is the side of the wall that is outside the room. `c`, `at`: −10,000 to 10,000. `w`: its width, 20–10,000.
- Door: `opens` `in` or `out` of the room, `hinge` `left` or `right` as seen from inside the room, facing it. Its height isn't stored: 204 cm, or the ceiling when lower.
- Window: `sill` (bottom, off the floor) ≥ 0 and `h` (its own height) ≥ 20; `sill + h` can't go above the room's `height`.
- An opening that matches no wall (the shape changed) is kept as it is and flagged by the page. So the server doesn't refuse one longer than its wall: only the page does, when it is edited.

**Room planner items** (`room_layouts.items`), one per placed piece:

```json
{"id": 1, "name": "Desk", "x": 320, "y": 40, "z": 0, "rot": 180,
 "boxes": [{"x": 0, "y": 0, "z": 0, "w": 120, "d": 60, "h": 75, "color": "#e0af68"}],
 "furniture_id": 7}
```

- `id`: chosen by the page, ≥ 1, unique within the layout. `name`: 1–100 chars.
- `x`, `y`: the centre of the piece's footprint (−10,000 to 10,000). `z`: its height off the floor (0–10,000). `rot`: 0, 90, 180 or 270 degrees, clockwise on the plan; at 0 the front faces +y.
- `boxes`: the same shape as `furniture.boxes`, 1–50 of them. Each box is placed from the piece's own top-left corner before rotation: `x`, `y` ≥ 0 across and into the piece, `z` ≥ 0 above the piece's bottom, `w`, `d`, `h` ≥ 1, a `#rrggbb` colour (stored lowercase). The piece's footprint is the bounding box of its boxes. A piece added by name and size is a one-box piece.
- `furniture_id`: the catalogue piece it was placed from, or null. Only informative: the boxes are a copy, so editing or deleting the catalogue piece never changes a placed one (as recipes copy their paints).

### Rules

- **Scoping**: every route needs the `tools` app (grant or admin) and only sees the user's own rows; anyone else's id is a 404.
- **Default paints**: listing paints when the user has none creates the five defaults first: Blue `#1b3a8c`, Red `#c62828`, Yellow `#f5c400`, White `#ffffff`, Black `#1a1a1a`, all in the search. So deleting every paint brings them back.
- At most 12 paints per user (409 past that). A taken name is a 409.
- Recipes are listed newest first.
- Deleting an account deletes its paints and recipes, its rooms (with their layouts) and catalogue furniture, and its Transfer rows (the files on disk go at the next backend start, see below).
- **Transfer quota**: at most 500 MB per file and 5 GB in all per user (the sum of `transfer_files.size`). The upload is counted as it streams and stopped as soon as it goes past either: 413 for the file, 409 for the quota, and the partial file is deleted. Snippets don't count.
- **Transfer storage**: a file is written to `.upload-<uuid>`, renamed into place, then its row is inserted; deleting removes the row, then the file. On every backend start a sweep deletes files under `transfer/` with no row (deleted accounts, a crash between the two steps, a restored `tools` schema) and leftover `.upload-*` files. A row whose file is missing answers 404 on download.
- Transfer files and snippets are listed together, newest first.
- **Room planner limits**: at most 50 rooms and 100 catalogue pieces per user, and 20 layouts per room (409 past them; an import of furniture that would pass 100 adds none of its pieces). A new room without layouts gets an empty "Layout 1"; a room always keeps at least one layout (deleting the last is a 409). Deleting a room deletes its layouts. Duplicating a room copies its shape, its doors and windows and every layout, named "<name> (copy)". Rooms are listed last changed first.

## Business rules (cross-schema)

- A table in an app schema may have a foreign key to `core` (e.g. `core.users.id`), never to another app's schema — apps stay independent of each other.

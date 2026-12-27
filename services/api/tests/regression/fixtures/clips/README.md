# Independent skate video evaluation

The empty registry is intentional until consented clips and human annotations are available. A passing offline test run cannot establish model accuracy. From `services/api`, run the following local preflight before spending any provider credits.

```sh
.venv/bin/python -m tests.regression.corpus
```

Collect at least 100 different attempts. Obtain approval to send each clip to the model provider. Keep the original MP4 files here, outside version control. Add labels to the `fixtures` array in the adjacent `registry.json` using anonymous IDs. Label before looking at any model output. A second reviewer should resolve ambiguous moments or record that the clip requires abstention. Do not include names, contact details or model answers in the metadata.

This illustrative record shows the format only. It does not count as a real attempt.

```json
{
  "id": "example",
  "clip": "example.mp4",
  "reviewer": "reviewer-a",
  "approved_for_evaluation": true,
  "conditions": ["clear"],
  "metadata": {"stance": "regular", "tricks": ["ollie"], "clip_label": "ollie"},
  "contract": {
    "landed_must_be": "yes",
    "expected_frame": {"event": "both_on", "view": "side_left", "at_ms": 1300}
  }
}
```

- Use `yes`, `no` or `unclear` for the outcome. Include makes and bails. Label the event separately from the eventual landing.
- Use the event vocabulary in `app/schemas/event_facts.json`. Record the source timestamp in milliseconds and the view as `side_left`, `side_right`, `front` or `rear`. Set `expected_frame` to JSON null when no reliable event can be identified. Include visible and unobservable cases.
- Include at least two of `regular`, `switch`, `nollie`, `fakie` and cover `poor_light`, `camera_motion`, `occlusion` and normal footage. Each MP4 must be at most 30 seconds. Byte-identical copies fail. Check for re-encodes and repeated attempts manually.
- A reviewer code and consent field record an attestation. The software cannot verify who annotated a clip, whether consent was valid or whether the labels are correct.

## Live run

Only after authorization for external processing and provider charges, configure `ONFLOW_GEMINI_API_KEY` and run the following command. One repeat evaluates every clip via the primary analysis and enrichment requests. Omitting the repeat setting defaults to five passes. Optional `consistency_check` entries add two passes each.

```sh
GEMINI_REGRESSION_ENABLED=1 GEMINI_REGRESSION_REPEATS=1 .venv/bin/python -m pytest tests/regression -q -rs
```

Check failures against the human labels. The contract requires matching outcome, view and event with less than 50 ms timing error, or abstention where labeled. Review results by condition and stance, especially false claims on obscured landings. A preflight pass establishes input readiness only.

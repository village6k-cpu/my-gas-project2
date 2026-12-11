"""Install the bounded operational stop check at Hermes' native finalization seam."""


def patch_loop(source):
    counter = "    api_call_count = 0\n"
    anchor = "                try:\n                    from agent.verification_stop import (\n"
    if source.count(counter) != 1 or source.count(anchor) != 1:
        raise ValueError("Hermes conversation loop changed; verify the finalization seam")
    rule = """                # Village's Slack runner keeps recoverable operational work in this turn.
                # Neither candidate nor nudge is persisted or delivered as a final reply.
                if getattr(agent, "platform", "") == "slack" and agent.iteration_budget.remaining > 0:
                    try:
                        from agent.village_workflow import build_nudge

                        village_nudge = build_nudge(
                            messages=messages,
                            response=final_response,
                            attempts=village_workflow_attempts,
                        )
                    except Exception:
                        logger.debug("Village workflow stop check failed", exc_info=True)
                        village_nudge = None
                    if village_nudge:
                        village_workflow_attempts += 1
                        final_msg["_pre_verify_synthetic"] = True
                        messages.append(final_msg)
                        messages.append({
                            "role": "user",
                            "content": village_nudge,
                            "_pre_verify_synthetic": True,
                        })
                        agent._session_messages = messages
                        final_response = None
                        continue

"""
    if "from agent.village_workflow import build_nudge" in source:
        return source
    return source.replace(counter, counter + "    village_workflow_attempts = 0\n", 1).replace(
        anchor, rule + anchor, 1
    )

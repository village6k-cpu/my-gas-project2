"""Install the bounded operational stop check at Hermes' native finalization seam."""


def patch_loop(source):
    counter = "    api_call_count = 0\n"
    anchor = "                try:\n                    from agent.verification_stop import (\n"
    if source.count(counter) != 1 or source.count(anchor) != 1:
        raise ValueError("Hermes conversation loop changed; verify the finalization seam")
    rule = """                # Village's Slack runner keeps recoverable operational work in this turn.
                # Neither candidate nor nudge is persisted or delivered as a final reply.
                if getattr(agent, "platform", "") == "slack":
                    try:
                        from agent.village_workflow import build_nudge, correct_unverified_completion

                        village_nudge = None
                        if api_call_count < agent.max_iterations and agent.iteration_budget.remaining > 0:
                            village_nudge = build_nudge(
                                messages=messages,
                                response=final_response,
                                attempts=village_workflow_attempts,
                                context=getattr(agent, "ephemeral_system_prompt", None),
                            )
                        if not village_nudge:
                            village_correction = correct_unverified_completion(
                                messages=messages, response=final_response,
                            )
                            if village_correction:
                                final_response = village_correction
                                final_msg["content"] = village_correction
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
        if rule in source:
            return source
        previous = rule.replace('                                context=getattr(agent, "ephemeral_system_prompt", None),\n', '')
        if source.count(previous) != 1:
            raise ValueError("Unknown version of Village stop check")
        return source.replace(previous, rule, 1)
    return source.replace(counter, counter + "    village_workflow_attempts = 0\n", 1).replace(
        anchor, rule + anchor, 1
    )

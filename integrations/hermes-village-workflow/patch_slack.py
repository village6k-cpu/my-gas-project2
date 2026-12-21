"""Install the upload receipt and same-thread ephemeral prompt in Hermes Slack."""


def patch_slack(source):
    if 'from agent.village_preview import prepare_pdf, uploaded_pdf' in source:
        if 'from agent.village_preview import preview_context' not in source:
            raise ValueError('partial Slack preview installation')
        return source
    start = source.index('    async def send_document(')
    end = source.index('    async def get_chat_info(', start)
    doc = source[start:end]
    before = '            last_exc = None'
    after = '                    self._record_uploaded_file_thread(chat_id, thread_ts, metadata)'
    context = '        _channel_prompt = "\\n\\n".join(\n            part for part in (_identity_prompt, _current_event_prompt, _channel_prompt)'
    if (doc.count(before), doc.count(after), doc.count('file=file_path,'), source.count(context)) != (1, 1, 1, 1):
        raise ValueError('Slack document or context seam changed')
    doc = doc.replace(before, """            from agent.village_preview import prepare_pdf, uploaded_pdf
            upload, pending = await asyncio.to_thread(
                prepare_pdf, self._metadata_team_id(metadata) or self._channel_team.get(chat_id),
                chat_id, thread_ts, file_path,
            )
""" + before).replace('file=file_path,', 'file=upload,')
    doc = doc.replace(after, after + '\n                    uploaded_pdf(pending, result)')
    source = source[:start] + doc + source[end:]
    return source.replace(context, """        from agent.village_preview import preview_context
        _preview = await asyncio.to_thread(preview_context, team_id, channel_id, thread_ts, original_text, ts)
""" + context[:-1] + ', _preview)')

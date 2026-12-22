-- Allow enriching `messages.media` (e.g. storing Gemini voice-note transcripts)
-- while keeping all other message columns append-only.

create or replace function public.messages_refuse_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.workspace_id, new.seller_id, new.conversation_id, new.direction,
      new.sender, new.body, new.provider_message_id, new.created_at)
     is distinct from
     (old.id, old.workspace_id, old.seller_id, old.conversation_id, old.direction,
      old.sender, old.body, old.provider_message_id, old.created_at) then
    raise exception 'messages are append-only: only status and media can change'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

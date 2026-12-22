-- Allow http:// and https:// URLs in messages.media so self-hosted WAHA
-- instances reachable over HTTP can persist inbound voice notes and media.
-- (Other schemes like javascript:, data:, and ftp: remain rejected.)

alter table public.messages drop constraint if exists messages_media_valid;

alter table public.messages
  add constraint messages_media_valid
  check (
    case
      when jsonb_typeof(media) = 'array' then
        jsonb_array_length(
          jsonb_path_query_array(
            media,
            '$[*]?(((@."url".type() == "string" && @."url" like_regex "^https?://") && @."contentType".type() == "string") && @."contentType" like_regex ".")'::jsonpath
          )
        ) = jsonb_array_length(media)
      else false
    end
  );

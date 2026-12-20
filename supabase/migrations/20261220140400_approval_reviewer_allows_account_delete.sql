-- Let a seller who has decided approval requests delete their account (T-092 fix).
--
-- reviewer_id points at auth.users with the default NO ACTION rule, checked
-- immediately. Deleting a seller's auth user cascades auth.users -> profiles ->
-- seller_profiles -> workspaces -> approval_requests, but the reviewer check
-- fires before that cascade reaches the requests, so the delete failed with
-- "approval_requests_reviewer_id_fkey" for anyone who had ever approved or
-- rejected a request. Found by the T-094 browser check.
--
-- Checking it at commit instead fixes that: by then the cascade has removed the
-- shop's requests, so nothing references the user. The rule itself is kept: if
-- a reviewer's decisions outlive them (say, a future staff reviewer on someone
-- else's shop), deleting that reviewer is still refused rather than silently
-- erasing or blanking the history. SET NULL is not an option either way: a
-- decided request must name its reviewer (approval_requests_reviewer_iff_decided).

alter table public.approval_requests
  drop constraint approval_requests_reviewer_id_fkey;

alter table public.approval_requests
  add constraint approval_requests_reviewer_id_fkey
  foreign key (reviewer_id) references auth.users (id)
  deferrable initially deferred;

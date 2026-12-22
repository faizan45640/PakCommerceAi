-- Align sales_agent_settings.auto_confirm_orders DB default with the strict
-- seller-approval default used by settings-service.ts and the dashboard UI.
-- Sellers can still opt in to auto-confirmation explicitly in Settings.

alter table public.sales_agent_settings
  alter column auto_confirm_orders set default false;

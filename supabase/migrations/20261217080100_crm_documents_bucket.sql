-- Private storage for shipment manifests (PDF or text). Admins only.
insert into storage.buckets (id, name, public, file_size_limit)
values ('crm-documents', 'crm-documents', false, 10485760)
on conflict (id) do nothing;

drop policy if exists crm_documents_admin_read on storage.objects;
create policy crm_documents_admin_read on storage.objects for select to authenticated
  using (bucket_id = 'crm-documents' and public.has_role(auth.uid(), 'admin'));
drop policy if exists crm_documents_admin_write on storage.objects;
create policy crm_documents_admin_write on storage.objects for insert to authenticated
  with check (bucket_id = 'crm-documents' and public.has_role(auth.uid(), 'admin'));
drop policy if exists crm_documents_admin_delete on storage.objects;
create policy crm_documents_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'crm-documents' and public.has_role(auth.uid(), 'admin'));

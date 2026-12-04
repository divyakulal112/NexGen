-- CivicLoop Reference Seed Data (Departments & Wards / Service Areas)
-- Run AFTER supabase/schema.sql in your Supabase SQL Editor.

INSERT INTO public.departments (code, name, description, default_categories, acceptance_sla_hours, resolution_sla_hours)
VALUES
  ('ROAD', 'Road Maintenance', 'Pothole repairs, asphalt resurfacing, footpath and curb restoration.', ARRAY['Potholes'], 12, 72),
  ('SANI', 'Sanitation', 'Solid waste collection, illegal dumping clearance, and street sweeping.', ARRAY['Garbage'], 8, 24),
  ('DRAI', 'Drainage Department', 'Stormwater drains, clogged culverts, sewage overflow, and flood prevention.', ARRAY['Drainage'], 6, 48),
  ('ELEC', 'Electrical Department', 'Streetlight poles, LED fixture outages, exposed wiring, and feeder pillars.', ARRAY['Streetlights'], 12, 36),
  ('WATR', 'Water Supply Department', 'Water main leaks, broken distribution valves, and supply pressure restoration.', ARRAY['Water supply'], 6, 24)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  default_categories = EXCLUDED.default_categories,
  acceptance_sla_hours = EXCLUDED.acceptance_sla_hours,
  resolution_sla_hours = EXCLUDED.resolution_sla_hours;

INSERT INTO public.areas (ward_code, name, zone, center_lat, center_lng, routing_overrides)
VALUES
  ('W-12', 'Ward 12 — Indiranagar East', 'East Zone', 12.9784, 77.6408, '{}'::jsonb),
  ('W-04', 'Ward 04 — Shivaji Nagar', 'Central Zone', 12.9857, 77.6057, '{}'::jsonb),
  ('W-09', 'Ward 09 — Koramangala South', 'South Zone', 12.9352, 77.6245, '{}'::jsonb),
  ('W-18', 'Ward 18 — Malleswaram North', 'North Zone', 13.0031, 77.5643, '{}'::jsonb)
ON CONFLICT (ward_code) DO UPDATE SET
  name = EXCLUDED.name,
  zone = EXCLUDED.zone,
  center_lat = EXCLUDED.center_lat,
  center_lng = EXCLUDED.center_lng;

-- NOTE ON DEMO OFFICER & ADMIN USERS:
-- Create users via Supabase Auth (Authentication -> Users -> Add user) and then promote their role:
-- UPDATE public.profiles SET role = 'admin', full_name = 'Vikram Rao (Admin)' WHERE email = 'admin@civicloop.demo';
-- UPDATE public.profiles SET role = 'officer', full_name = 'Rohan Kulkarni', department_id = (SELECT id FROM public.departments WHERE code = 'DRAI') WHERE email = 'drainage.officer@civicloop.demo';
-- UPDATE public.profiles SET role = 'officer', full_name = 'Meera Nair', department_id = (SELECT id FROM public.departments WHERE code = 'ROAD') WHERE email = 'roads.officer@civicloop.demo';

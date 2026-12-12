import { createClient } from 'npm:@supabase/supabase-js@2.57.0';
import { createRecipientPhotoHandler } from './handler.js';
const url=Deno.env.get('SUPABASE_URL')||'';
const anon=Deno.env.get('SUPABASE_ANON_KEY')||'';
const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
const options={auth:{persistSession:false,autoRefreshToken:false}};
Deno.serve(createRecipientPhotoHandler({auth:createClient(url,anon,options),admin:createClient(url,secret,options)}));

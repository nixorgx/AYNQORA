import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthService, validatePublicConfig } from '../src/auth.js';
import { resolvePage } from '../src/routes.js';
import { toConfigJavaScript } from '../scripts/public-config.mjs';

const settings={supabaseUrl:'https://example-project.supabase.co',supabasePublishableKey:'sb_publishable_abcdefghijklmnopqrstuvwxyz'};

test('missing and secret authentication configuration must be rejected',()=>{
  assert.equal(validatePublicConfig({}),false);
  assert.equal(validatePublicConfig({...settings,supabasePublishableKey:'sb_secret_this_is_not_public'}),false);
  assert.equal(validatePublicConfig({...settings,supabaseUrl:'http://example-project.supabase.co'}),false);
  assert.equal(validatePublicConfig(settings),true);
  assert.equal(createAuthService({}).available,false);
});

test('private Stellar pages redirect unsigned visitors to real sign-in',()=>{
  for (const name of ['overview','requests','send','transactions','wallet']) {
    assert.deepEqual(resolvePage(`#/app/${name}`,false,'anonymous'),{page:'login',requested:name});
    assert.deepEqual(resolvePage(`#/app/${name}`,true,'authenticated'),{page:name,requested:name});
  }
  assert.equal(resolvePage('#/app/wallet',false,'checking').page,'auth-loading');
  assert.equal(resolvePage('#/',false,'anonymous').page,'landing');
  assert.equal(resolvePage('#/register',false,'anonymous').page,'register');
  assert.equal(resolvePage('#/login',true,'authenticated').page,'overview');
});

test('verified login, registration and logout call real auth API methods',async()=>{
  const log=[];
  const user={id:'uid-123',email:'someone@example.com'};
  const fakeSdk={createClient(url,key,options){
    assert.equal(url,settings.supabaseUrl);
    assert.equal(key,settings.supabasePublishableKey);
    assert.equal(options.auth.persistSession,true);
    return {auth:{
      async getUser(){log.push('getUser');return {data:{user},error:null};},
      async signInWithPassword(input){log.push('signIn');assert.equal(input.email,'someone@example.com');return {data:{user},error:null};},
      async signUp(input){log.push('signUp');assert.match(input.options.emailRedirectTo,/\#\/login$/);return {data:{user,session:null},error:null};},
      async signOut(){log.push('signOut');return {error:null};},
      async resetPasswordForEmail(email,options){log.push('resetPassword');assert.match(options.redirectTo,/\#\/reset$/);return {error:null};},
      async updateUser(input){log.push('updatePassword');assert.equal(input.password,'another-password');return {error:null};},
      onAuthStateChange(listener){return {data:{subscription:{unsubscribe(){log.push('unsubscribe');}}}};},
    }};
  }};
  const original=globalThis.location;
  globalThis.location={origin:'https://aynqora.example',pathname:'/'};
  try {
    const service=createAuthService(settings,fakeSdk);
    assert.equal(service.configured,true);
    assert.equal(service.available,true);
    assert.equal((await service.getUser()).id,'uid-123');
    await service.signIn('someone@example.com','secret-passphrase');
    await service.signUp('someone@example.com','secret-passphrase');
    await service.resetPassword('someone@example.com');
    await service.updatePassword('another-password');
    await service.signOut();
    service.subscribe(()=>{})();
    assert.deepEqual(log,['getUser','signIn','signUp','resetPassword','updatePassword','signOut','unsubscribe']);
  } finally { globalThis.location=original; }
});

test('public config script escapes HTML without exposing server secrets',()=>{
  const generated=toConfigJavaScript({...settings,supabaseUrl:'<script>'});
  assert.ok(!generated.includes('<script>'));
  assert.ok(generated.includes('window.AYNQORA_CONFIG'));
});

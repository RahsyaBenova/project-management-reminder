export function emailAuth(url,key,fetcher = fetch) {
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are required.');
  const project = new URL(url);
  if (project.protocol !== 'https:') throw new Error('SUPABASE_URL must use HTTPS.');
  const api = new URL('/auth/v1/',project);

  async function post(path,body) {
    const response = await fetcher(new URL(path,api),{
      method:'POST',headers:{apikey:key,'Content-Type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;
    return response.json();
  }

  return {
    requestCode:email => post('otp',{email,create_user:true}),
    async verifyCode(email,token) {
      const data = await post('verify',{email,token,type:'email'});
      const user = data?.user;
      if (!user?.id || user.email?.toLowerCase() !== email || !user.email_confirmed_at) return null;
      const fullName = user.user_metadata?.full_name;
      const name = typeof fullName === 'string' && fullName.trim() ? fullName.trim().slice(0,100) : email;
      return {subject:user.id,email,name};
    }
  };
}

using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Reflection;
using System.Drawing;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;
class Desktop:Form {
 readonly WebView2 web=new WebView2();
 readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=16777216};
 readonly string dir=AppDomain.CurrentDomain.BaseDirectory;
 readonly string prefs=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Clonador.config.txt");
 string parent,url="",target,err="",depth="2",jobs="64",pages="10";
 bool light,busy,stopping,finished,preview;
 Process child;
 string appId="1584292312970956934";bool enabled=true;
 DiscordRPC.DiscordRpcClient rpc;
 DiscordRPC.Timestamps clock;
 void RpcStatus(DiscordRPC.DiscordRpcClient source,string value){
  if(IsDisposed||Disposing||!IsHandleCreated)return;
  try{BeginInvoke(new Action(()=>{if(source==rpc&&!IsDisposed){LogRpc(value);Send(new {rpc=value});}}));}catch(InvalidOperationException){}
 }
 void LogRpc(string value){
  log.AppendLine("Discord: "+value);

 }
 void Disconnect(){
  var old=rpc;rpc=null;
  if(old!=null){try{old.ClearPresence();}catch(Exception){}old.Dispose();}
 }
 void Publish(){
  if(rpc==null)return;
  try{rpc.SetPresence(new DiscordRPC.RichPresence{
   Type=DiscordRPC.ActivityType.Playing, Details="Приложение создано 333 Dev.",
   State="Клонирование страниц",Timestamps=clock,
   Assets=new DiscordRPC.Assets{LargeImageKey="https://raw.githubusercontent.com/Glorious-x7/Sloy/main/assets/Olho-v2.png",LargeImageText="Слой"}
  });}catch(Exception){RpcStatus(rpc,"Não foi possível enviar a atividade.");}
 }
 void Connect(){
  Disconnect();
  if(preview||!enabled){Send(new {rpc="Desativado"});return;}
  if(!System.Text.RegularExpressions.Regex.IsMatch(appId,"^[0-9]{17,20}$")){Send(new {rpc="Aguardando o Application ID do Discord."});return;}
  try{
   var client=new DiscordRPC.DiscordRpcClient(appId);rpc=client;
   client.OnReady+=(a,b)=>RpcStatus(client,"Discord conectado");
   // DiscordRPC 1.6.1.70 calls StartsWith on a missing small key.
   // Normalize only the received acknowledgment, never the outgoing activity.
   client.OnRpcMessage+=(sender,message)=>{
    var update=message as DiscordRPC.Message.PresenceMessage;
    if(update==null||update.Presence==null||update.Presence.Assets==null)return;
    var images=update.Presence.Assets;
    if(images.LargeImageKey!=null && images.SmallImageKey==null)images.SmallImageKey="0";
   };
   client.OnPresenceUpdate+=(a,b)=>{
    if(b.Presence!=null && b.Presence.Details=="Приложение создано 333 Dev." && b.Presence.State=="Клонирование страниц")
     RpcStatus(client,"Atividade confirmada pelo Discord");
   };
   client.OnConnectionFailed+=(a,b)=>RpcStatus(client,"Aguardando o Discord para desktop");
   client.OnClose+=(a,b)=>RpcStatus(client,"Discord desconectado");
   client.OnError+=(a,b)=>RpcStatus(client,"O Discord não aceitou a atividade. Confira o ID.");
   Send(new {rpc="Conectando ao Discord…"});
   clock=DiscordRPC.Timestamps.Now;client.Initialize();Publish();
  }catch(Exception){Disconnect();Send(new {rpc="Não foi possível conectar ao Discord."});}
 }
 StringBuilder log=new StringBuilder();
 void Send(object data){web.CoreWebView2.PostWebMessageAsJson(json.Serialize(data));}
 string maxPages="";
 readonly Panel caption=new Panel{BackColor=Color.Black,Dock=DockStyle.Top,Height=34};
 [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ReleaseCapture();
 [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd,int msg,IntPtr wp,IntPtr lp);
 void ToggleSize(){
  if(WindowState==FormWindowState.Maximized){WindowState=FormWindowState.Normal;return;}
  var screen=Screen.FromControl(this);
  MaximizedBounds=new Rectangle(screen.WorkingArea.X-screen.Bounds.X,screen.WorkingArea.Y-screen.Bounds.Y,screen.WorkingArea.Width,screen.WorkingArea.Height);
  WindowState=FormWindowState.Maximized;
 }
 void CreateCaption(){
  FormBorderStyle=FormBorderStyle.None;
  Padding=new Padding(4,3,4,4);
  Controls.Add(caption);
  caption.Paint+=(s,e)=>{
   e.Graphics.DrawIcon(Icon,new Rectangle(9,8,18,18));
   TextRenderer.DrawText(e.Graphics,Text,Font,new Rectangle(33,0,140,34),Color.White,TextFormatFlags.Left|TextFormatFlags.VerticalCenter);
  };
  caption.MouseDown+=(s,e)=>{
   if(e.Button!=MouseButtons.Left)return;
   if(e.Clicks>1){ToggleSize();return;}
   ReleaseCapture();SendMessage(Handle,0xA1,(IntPtr)2,IntPtr.Zero);
  };
  for(int i=0;i<3;i++){
   int id=2-i;
   var b=new Button{Dock=DockStyle.Right,Width=46,BackColor=Color.Black,ForeColor=Color.White,FlatStyle=FlatStyle.Flat,TabStop=false,AccessibleName=new[]{"Fechar","Maximizar","Minimizar"}[id]};
   b.FlatAppearance.BorderSize=0;b.FlatAppearance.MouseOverBackColor=id==0?Color.FromArgb(196,43,28):Color.FromArgb(38,38,38);
   b.Paint+=(s,e)=>{
    var g=e.Graphics;var p=Pens.White;
    if(id==0){g.DrawLine(p,18,12,28,22);g.DrawLine(p,18,22,28,12);}
    if(id==1){
     if(WindowState==FormWindowState.Maximized){g.DrawLines(p,new[]{new Point(20,13),new Point(20,11),new Point(29,11),new Point(29,20),new Point(27,20)});g.DrawRectangle(p,17,14,9,9);}
     else g.DrawRectangle(p,18,12,10,10);
    }
    if(id==2)g.DrawLine(p,18,17,28,17);
   };
   b.Click+=(s,e)=>{if(id==0)Close();else if(id==1)ToggleSize();else WindowState=FormWindowState.Minimized;};
   caption.Controls.Add(b);
  }
  Resize+=(s,e)=>caption.Invalidate(true);
 }
 protected override void WndProc(ref Message m){
  if(m.Msg==0xA3 && m.WParam.ToInt32()==2){ToggleSize();return;}
  base.WndProc(ref m);
  if(m.Msg!=0x84||WindowState!=FormWindowState.Normal)return;
  var pt=PointToClient(new Point(m.LParam.ToInt32()));
  bool left=pt.X<5,right=pt.X>=Width-5,top=pt.Y<4,bottom=pt.Y>=Height-5;
  int edge=top?(left?13:right?14:12):bottom?(left?16:right?17:15):left?10:right?11:0;
  if(edge!=0)m.Result=(IntPtr)edge;
 }
 Desktop(bool shot){
 preview=shot; Text="Слой";Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);BackColor=Color.Black;StartPosition=FormStartPosition.CenterScreen;
 ClientSize=new Size(1060,748);MinimumSize=new Size(835,656);web.Dock=DockStyle.Fill;web.DefaultBackgroundColor=Color.Black;Controls.Add(web);CreateCaption();
 if(preview){Opacity=0;ShowInTaskbar=false;}
 parent=dir;
 if(!preview&&File.Exists(prefs)){var a=File.ReadAllLines(prefs);if(a.Length>=5){url=a[0];if(Directory.Exists(a[1]))parent=a[1];depth=a[2];jobs=a[3];pages=a[4];light=a.Length>5&&a[5]=="True";}}
 if(!preview&&File.Exists(prefs)){var lines=File.ReadAllLines(prefs);if(lines.Length>8)maxPages=lines[8];if(lines.Length>=8){if(lines[6]!="")appId=lines[6];enabled=lines[7]=="True";}}
 FormClosed+=(a,b)=>Disconnect();
 Shown+=Init;FormClosing+=(s,e)=>{if(busy){e.Cancel=true;Stop();}};
 }
 string LogoData(){using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png"))using(var m=new MemoryStream()){s.CopyTo(m);return Convert.ToBase64String(m.ToArray());}}
 string Resource(string name){using(var r=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream(name)))return r.ReadToEnd();}
 async void Init(object sender,EventArgs args){
 try{
 var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ClonadorWebView"));
 await web.EnsureCoreWebView2Async(env);
 var core=web.CoreWebView2;
 core.Settings.AreDefaultContextMenusEnabled=false;core.Settings.AreDevToolsEnabled=false;core.Settings.AreBrowserAcceleratorKeysEnabled=false;
 web.AllowExternalDrop=false;
 core.NavigationStarting+=(s,e)=>{if(e.Uri!="about:blank"&&!e.Uri.StartsWith("data:text/html"))e.Cancel=true;};
 core.NewWindowRequested+=(s,e)=>e.Handled=true;
 web.WebMessageReceived+=(s,e)=>{try{HandleCommand(json.Deserialize<Dictionary<string,object>>(e.TryGetWebMessageAsString()));}catch(Exception ex){Send(new {notice=ex.Message});}};
 core.NavigateToString(Resource("desktop.html").Replace("/*SITE*/",Resource("theme.css")).Replace("LOGO_DATA",LogoData()));
 }catch(Exception ex){if(preview)File.WriteAllText(Path.Combine(dir,"web-error.txt"),ex.ToString());else MessageBox.Show(ex.Message);Close();}
 }
 async void Shot(){
 await System.Threading.Tasks.Task.Delay(1300);
 using(var bitmap=new Bitmap(caption.Width,caption.Height)){
  caption.DrawToBitmap(bitmap,caption.ClientRectangle);bitmap.Save(Path.Combine(dir,"caption.png"),System.Drawing.Imaging.ImageFormat.Png);
 }
 using(var f=File.Create(Path.Combine(dir,"preview.png")))await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,f);
 Close();
 }
 Uri Address(){
 Uri u;var value=url.Trim();if(!value.Contains("://"))value="https://"+value;
 return Uri.TryCreate(value,UriKind.Absolute,out u)&&(u.Scheme=="https"||u.Scheme=="http")&&u.UserInfo==""&&u.HostNameType!=UriHostNameType.IPv6?u:null;
 }
 void UpdatePath(){
 var u=Address();var host=u==null?"":u.IdnHost;if(host.StartsWith("www."))host=host.Substring(4);
 target=host==""?null:Path.Combine(parent,host+"-mirror");
 Send(new {folder=target??parent,valid=u!=null,exists=Directory.Exists(target),report=target!=null&&File.Exists(target+".falhas.json")});
 }
 void Save(){
 if(preview)return;
 var u=Address();
 try{File.WriteAllLines(prefs,new[]{u==null?"":u.GetLeftPart(UriPartial.Authority),parent,depth,jobs,pages,light.ToString(),appId,enabled.ToString(),maxPages});}catch(IOException){}
 }
 void HandleCommand(Dictionary<string,object> d){
 var cmd=(string)d["cmd"];
 if(cmd=="ready"){Send(new {init=true,url,depth,jobs,pages,maxPages,light,appId,enabled});UpdatePath();Connect();if(preview)Shot();return;}
 if(cmd=="discord"||cmd=="start"){
  maxPages=String.IsNullOrEmpty(d["maxPages"] as string)?"":Limit(d["maxPages"],1,9999999);
 }
 if(cmd=="discord"){string next=(string)d["id"];if(next!=""&&!System.Text.RegularExpressions.Regex.IsMatch(next,"^[0-9]{17,20}$"))return;appId=next;enabled=(bool)d["enabled"];Save();Connect();return;}
 if(cmd=="theme"){light=(bool)d["light"];Save();return;}
 if(cmd=="stop"){Stop();return;}
 if(cmd=="logs"){Send(new {view="Registro da sessão",text=log.Length>0?log.ToString():"Nenhuma execução nesta sessão."});return;}
 if(cmd=="open"&&Directory.Exists(target)){Process.Start("explorer.exe","\""+target+"\"");return;}
 if(cmd=="report"&&target!=null){
 string file=target+".falhas.json";if(!File.Exists(file))return;
 var items=json.Deserialize<List<Dictionary<string,object>>>(File.ReadAllText(file));
 var rows=new StringBuilder();
 foreach(var a in items){rows.AppendLine(a["reason"]+"   "+a["url"]);if(a.ContainsKey("substituta"))rows.AppendLine("Alternativa: "+a["substituta"]);rows.AppendLine();}
 Send(new {view="Falhas registradas ("+items.Count+")",text=items.Count>0?rows.ToString():"Nenhuma falha registrada."});return;}
 if(busy)return;
 if(cmd=="browse"){using(var dialog=new FolderBrowserDialog{SelectedPath=parent,Description="Escolha a pasta onde criar o espelho"}){if(dialog.ShowDialog(this)==DialogResult.OK){parent=dialog.SelectedPath;UpdatePath();Save();}}return;}
 if(cmd=="url"||cmd=="start"){url=(string)d["url"];UpdatePath();}
 if(cmd=="start")StartCopy(d);
 }
 string Limit(object val,int min,int max){int n;if(!int.TryParse(val as string,out n)||n<min||n>max)throw new Exception("Confira os limites nas configurações.");return n.ToString();}
 void Stop(){if(!busy||stopping)return;stopping=true;try{child.StandardInput.WriteLine("stop");child.StandardInput.Flush();}catch(IOException){}}
 void Read(string s){
 if(s==null)return;
 if(s.StartsWith("@ui ")){
 var data=s.Substring(4);if(data.StartsWith("{\"finished\":true"))finished=true;
 web.CoreWebView2.PostWebMessageAsJson(data);return;
 }
 if(log.Length>60000)log.Remove(0,30000);log.AppendLine(s);if(s.Contains("erro:"))err=s;
 }
 void StartCopy(Dictionary<string,object> d){
 var u=Address();if(u==null)throw new Exception("Informe um endereço HTTP ou HTTPS válido.");
 depth=Limit(d["depth"],0,20);jobs=Limit(d["jobs"],1,128);pages=Limit(d["pages"],1,32);
 string args="clonador.mjs \""+u.AbsoluteUri+"\" -m --plain -d "+depth+" -c "+jobs+" --pages "+pages+" -o \""+target+"\"";
 if(maxPages!="")args+=" --max-pages "+maxPages;
 if((bool)d["render"])args+=" --render-all";if((bool)d["refresh"])args+=" --refresh-pages";if((bool)d["retry"])args+=" --retry-failed";
 if(!File.Exists(Path.Combine(dir,"clonador.mjs")))throw new Exception("Mantenha o executável na pasta do clonador.");
 var si=new ProcessStartInfo("node.exe",args){WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
 si.EnvironmentVariables["CLONADOR_DESKTOP"]="1";Save();log.Clear();err="";finished=false;
 var p=new Process{StartInfo=si};
 p.OutputDataReceived+=(a,b)=>BeginInvoke(new Action(()=>Read(b.Data)));
 p.ErrorDataReceived+=(a,b)=>BeginInvoke(new Action(()=>Read(b.Data)));
 p.Start();busy=true;child=p;Send(new {started=true});p.BeginOutputReadLine();p.BeginErrorReadLine();
 System.Threading.Tasks.Task.Run(()=>{p.WaitForExit();BeginInvoke(new Action(()=>{
 busy=false;stopping=false;p.Dispose();child=null;
 Send(new {end=true,error=finished?"":err==""?"Confira o registro da sessão.":err});UpdatePath();
 }));});
 }
 [STAThread]static void Main(string[] args){Application.EnableVisualStyles();Application.Run(new Desktop(args.Length>0&&args[0]=="--preview"));}
}


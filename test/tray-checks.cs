using System;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Diagnostics;
using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace AbCde {
    internal static class Checks {
        static void Require(bool pass,string what) {
            if(!pass)throw new Exception("Failed: "+what);
            Console.WriteLine("PASS "+what);
        }
        static int FreePort() {
            var s=new TcpListener(IPAddress.Loopback,0);
            s.Start();
            try{return ((IPEndPoint)s.LocalEndpoint).Port;} finally{s.Stop();}
        }
        static void Reject(Action action,string what){
            try{action();}catch(Exception e){Console.WriteLine("PASS "+what+" ("+e.Message+")");return;}
            throw new Exception("Expected refusal: "+what);
        }
        static void RejectZip(Releases r,string path,string name) {
            using(var zip=new ZipArchive(File.Create(path),ZipArchiveMode.Create)){
                zip.CreateEntry(name);
            }
            string hash;
            using(var file=File.OpenRead(path))hash=Releases.Digest(file);
            Reject(()=>r.Install(path,hash),"reject "+name);
        }
        [STAThread] static void Main(string[] args){
            string home=Path.Combine(Path.GetTempPath(),"ab-tray-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(home);
            Console.WriteLine("Fixture "+home);
            var r=new Releases(home);
            var server=new Server(r);
            State live=null;
            try{
                r.Save(new Preferences{port=FreePort()});
                string zip=args[0];
                Reject(()=>r.Install(zip,new string('0',64)),"reject wrong hash");
                RejectZip(r,Path.Combine(home,"bad.zip"),"codex/../../../outside");
                RejectZip(r,Path.Combine(home,"missing.zip"),"LICENSE");
                Tray.Bootstrap(r);
                var version=r.prefs.current==null?r.Install(zip,File.ReadAllText(zip+".sha256").Split(' ')[0]):r.prefs.current.Split('-')[0];
                Require(new Releases(home).prefs.current==r.prefs.current,"ZIP selection persists");
                string previous=r.prefs.current;
                var changed=Path.Combine(home,"update.zip");
                File.Copy(zip,changed);
                using(var archive=new ZipArchive(File.Open(changed,FileMode.Open),ZipArchiveMode.Update)){
                    using(var note=new StreamWriter(archive.GetEntry("README.md").Open()))note.Write("Fixture update");
                }
                string updatedHash;
                using(var stream=File.OpenRead(changed))updatedHash=Releases.Digest(stream);
                r.Install(changed,updatedHash);
                Require(r.prefs.previous==previous && r.prefs.current!=previous,"side by side update");
                r.Activate(r.prefs.previous);
                Require(new Releases(home).prefs.current==previous,"rollback");
                Require(server.Status().pid==0,"no demand start from status");
                var other=new TcpListener(IPAddress.Loopback,r.prefs.port);
                other.Start();
                try {Reject(()=>server.Start(),"port conflict");} finally{other.Stop();}
                live=server.Start();
                Require(live.version==version && live.port==r.prefs.port,"start exact release and port");
                var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:"+live.port+"/api/state");
                request.Proxy=null;
                request.KeepAlive=false;
                try{request.GetResponse().Close();throw new Exception("Unauthenticated read succeeded");}
                catch(WebException e){Require(((HttpWebResponse)e.Response).StatusCode==HttpStatusCode.Forbidden,"protected dashboard");e.Response.Close();}
                using(var web=new TcpClient("127.0.0.1",live.port.Value)){
                    Reject(()=>server.Stop(live),"open dashboard connection");
                }
                Reject(()=>server.Start(),"duplicate start");
                Reject(()=>server.Stop(new State{pid=live.pid,trayInstance=Guid.NewGuid().ToString()}),"stale instance");
                string pipe;
                using(var sha=SHA256.Create())pipe="agent-bridge-"+BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(home.ToLowerInvariant()))).Replace("-","").Substring(0,12).ToLowerInvariant()+"-p2";
                using(var busy=new NamedPipeClientStream(".",pipe,PipeDirection.InOut)){
                    busy.Connect(2000);
                    Reject(()=>server.Stop(live),"connected client");
                    Require(server.Status().pid==live.pid,"blocked stop keeps server alive");
                }
                var before=live;
                r.Save(new Preferences{port=FreePort(),current=r.prefs.current});
                live=server.Restart(before);
                Require(live.trayInstance!=before.trayInstance && live.port==r.prefs.port && live.port!=before.port,"restart on new port");
                server.Stop(live);
                live=null;
                Require(server.Status().pid==0,"clean stop");
                RejectZip(r,Path.Combine(home,"bad-update.zip"),"../override");
                Require(new Releases(home).prefs.current==r.prefs.current,"failed update keeps selected release");
            }finally{
                if(live!=null)try{server.Stop(live);}catch{Console.WriteLine("Check fixture owner "+live.pid);}
            }
        }
    }
}

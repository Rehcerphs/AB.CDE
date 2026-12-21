using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Web.Script.Serialization;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;

namespace AbCde {
    public class State {
        public int pid, runningJobs, connectedClients;
        public int? port;
        public string version, trayInstance, reason;
        public bool stopped;
        public string Describe() {
            if(pid==0) return "Server stopped";
            return "Running "+version+(port.HasValue?"  ·  localhost:"+port:"  ·  no dashboard reported");
        }
    }

    internal class Server {
        readonly Releases releases;
        readonly string node;
        internal Server(Releases r) {
            releases=r;
            node=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe");
        }
        Process Launch(string command,bool background) {
            string cli=releases.Cli(releases.prefs.current);
            if (!File.Exists(node)) throw new FileNotFoundException("Install Node.js 24+ in Program Files first.");
            if (!File.Exists(cli)) throw new FileNotFoundException("Install a server ZIP first.");
            var options=new ProcessStartInfo(node,"\""+cli+"\" "+command) {
                UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=releases.home,
                RedirectStandardOutput=!background,RedirectStandardError=!background
            };
            foreach(string key in new System.Collections.ArrayList(options.EnvironmentVariables.Keys))
                if(key.StartsWith("AGENT_BRIDGE_",StringComparison.OrdinalIgnoreCase)||key=="NODE_OPTIONS")
                    options.EnvironmentVariables.Remove(key);
            options.EnvironmentVariables["AGENT_BRIDGE_HOME"]=releases.home;
            return Process.Start(options);
        }
        State Run(string args) {
            using(var child=Launch(args,false)) {
                var output=child.StandardOutput.ReadToEndAsync();
                var errors=child.StandardError.ReadToEndAsync();
                if(!child.WaitForExit(12000)) throw new TimeoutException("Server did not answer in time. Refresh status before retrying.");
                if(child.ExitCode!=0) throw new InvalidOperationException("Server command failed. Check the running version and local logs.");
                return args=="tray-open"?null:new JavaScriptSerializer().Deserialize<State>(output.Result);
            }
        }
        internal State Status() {return Run("tray-status");}
        internal void Open() {Run("tray-open");}
        internal static void CheckPort(int port) {
            var probe=new TcpListener(IPAddress.Loopback,port);
            try {probe.ExclusiveAddressUse=true;probe.Start();}
            catch(SocketException){throw new IOException("Port "+port+" is unavailable. Choose another local port.");}
            finally {probe.Stop();}
        }
        internal State Start() {
            var before=Status();
            if(before.pid!=0) throw new InvalidOperationException("A broker is already running. Refresh status before restarting.");
            int port=releases.prefs.port;
            CheckPort(port);
            using(var child=Launch("tray-server "+port,true)) {
                var watch=Stopwatch.StartNew();
                while(watch.ElapsedMilliseconds<18000 && !child.WaitForExit(350)) {
                    State active;
                    try {active=Status();} catch(InvalidOperationException){continue;}
                    if(active.pid==child.Id && active.port==port && active.trayInstance!=null)return active;
                }
            }
            throw new IOException("Startup could not be confirmed. Check status and the local logs.");
        }
        internal void Stop(State confirmed) {
            Guid id;
            if(confirmed.pid<1||!Guid.TryParseExact(confirmed.trayInstance,"D",out id))
                throw new InvalidOperationException("This broker predates tray controls or is embedded. Close it through its original host.");
            // Never signal or terminate by PID. The authenticated broker checks the instance again.
            using(var process=Process.GetProcessById(confirmed.pid)){
                var result=Run("tray-stop "+confirmed.pid+" "+id.ToString("D"));
                if(!result.stopped)throw new InvalidOperationException(result.reason??"Server changed. Refresh status.");
                if(!process.WaitForExit(15000))throw new TimeoutException("Still draining. No replacement was launched.");
            }
        }
        internal State Restart(State confirmed) {
            if(confirmed.port!=releases.prefs.port)CheckPort(releases.prefs.port);
            Stop(confirmed);
            return Start();
        }
    }
}

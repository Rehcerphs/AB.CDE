using System;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Collections.Generic;

namespace AbCde {
    public class Preferences {
        public int port = 4778;
        public bool startServer;
        public string current, previous;
    }

    internal class Releases {
        internal readonly string home, root;
        internal Preferences prefs;
        static readonly JavaScriptSerializer json = new JavaScriptSerializer();
        string Catalog { get { return Path.Combine(root,"settings.json"); } }
        internal Releases(string bridge) {
            home = bridge;
            root = Path.Combine(home,"tray");
            Directory.CreateDirectory(root);
            prefs = File.Exists(Catalog) ? json.Deserialize<Preferences>(File.ReadAllText(Catalog)) : new Preferences();
            if (prefs == null || prefs.port < 1024 || prefs.port > 65535) throw new InvalidDataException("Invalid tray settings.");
            if (!File.Exists(Catalog)) {
                // Respect the last published port on first use. Never copy the authenticated URL.
                string info = Path.Combine(home,"dashboard.json");
                if (File.Exists(info)) {
                    var saved = json.Deserialize<Preferences>(File.ReadAllText(info));
                    if (saved != null && saved.port >= 1024 && saved.port <= 65535) prefs.port = saved.port;
                }
            }
        }

        internal void Save(Preferences next) {
            if (next.port < 1024 || next.port > 65535) throw new InvalidDataException("Invalid port.");
            string tmp = Catalog + "." + Guid.NewGuid().ToString("N");
            File.WriteAllText(tmp,json.Serialize(next),new UTF8Encoding(false));
            if (File.Exists(Catalog)) File.Replace(tmp,Catalog,null);
            else File.Move(tmp,Catalog);
            prefs = next;
        }

        internal string Cli(string id) {
            if (id == null || !Regex.IsMatch(id,@"^\d+\.\d+\.\d+-[a-f0-9]{16}\z"))
                throw new InvalidDataException("Install a server ZIP first.");
            return Path.Combine(root,"releases",id,"codex","dist","cli.mjs");
        }

        internal void Activate(string id) {
            if (!File.Exists(Cli(id))) throw new InvalidDataException("Release files are unavailable.");
            if (prefs.current == id) return;
            Save(new Preferences { port=prefs.port,startServer=prefs.startServer,previous=prefs.current,current=id });
        }

        internal static string Digest(Stream file) {
            file.Position=0;
            using (var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant();
        }

        static string Manifest(string stage,string relative) {
            var file=Path.Combine(stage,relative);
            if (new FileInfo(file).Length > 1024*1024) throw new InvalidDataException("Oversized manifest.");
            var data=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(file));
            if (!Object.Equals(data["name"],"ab.cde")) throw new InvalidDataException("Wrong product.");
            return (string)data["version"];
        }

        // Treat archives as data. Do not run hooks or bundled programs during installation.
        internal string Install(string path,string expected) {
            if (!Regex.IsMatch(expected??"", @"\A[0-9a-fA-F]{64}\z")) throw new InvalidDataException("A SHA-256 checksum is required.");
            using (var file=File.OpenRead(path)) {
                if (file.Length > 256L*1024*1024) throw new InvalidDataException("Package too large.");
                string hash=Digest(file);
                if (!String.Equals(hash,expected,StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("ZIP checksum mismatch.");
                file.Position=0;
                string parent=Path.Combine(root,"releases");
                Directory.CreateDirectory(parent);
                string stage=Path.Combine(parent,"pending-"+Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(stage);
                try {
                    using(var archive=new ZipArchive(file,ZipArchiveMode.Read)) {
                        if (archive.Entries.Count>5000) throw new InvalidDataException("Too many files.");
                        long remaining=512L*1024*1024;
                        var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                        foreach(var entry in archive.Entries) {
                            string name=entry.FullName;
                            if (!names.Add(name) || name.Length>220 || name.Contains("\\") ||
                                !Regex.IsMatch(name,@"\A(?:(?:codex|antigravity|dsh)/.+|LICENSE|README(?:\.agent-bridge)?\.md|THIRD_PARTY_NOTICES\.md|ANTIGRAVITY_WAKER\.md)\z") ||
                                ((entry.ExternalAttributes>>16)&0xf000)==0xa000)
                                throw new InvalidDataException("Invalid package layout.");
                            foreach(string part in name.Split('/')) {
                                if (part.Length==0 || part.EndsWith(".") || part.EndsWith(" ") ||
                                    part.IndexOfAny(Path.GetInvalidFileNameChars())>=0 ||
                                    Regex.IsMatch(part,@"^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)",RegexOptions.IgnoreCase))
                                    throw new InvalidDataException("Unsafe archive path.");
                            }
                            string dest=Path.GetFullPath(Path.Combine(stage,name));
                            if (!dest.StartsWith(stage+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase) ||
                                entry.Length>remaining || entry.Length>67108864) throw new InvalidDataException("Unsafe archive entry.");
                            Directory.CreateDirectory(Path.GetDirectoryName(dest));
                            using(var input=entry.Open())
                            using(var output=new FileStream(dest,FileMode.CreateNew,FileAccess.Write)) {
                                byte[] buf=new byte[32768]; int n;
                                while((n=input.Read(buf,0,buf.Length))!=0) {
                                    remaining-=n;
                                    if (remaining<0 || output.Position+n>entry.Length) throw new InvalidDataException("Invalid expanded size.");
                                    output.Write(buf,0,n);
                                }
                                if(output.Position!=entry.Length)throw new InvalidDataException("Truncated entry.");
                            }
                        }
                    }
                    string version=Manifest(stage,"codex/.codex-plugin/plugin.json");
                    if(!Regex.IsMatch(version,@"^\d+\.\d+\.\d+\z") || new Version(version)<new Version(0,34,2) ||
                        version!=Manifest(stage,"antigravity/plugin.json") || version!=Manifest(stage,"dsh/plugin.json"))
                        throw new InvalidDataException("Use a matching AB.CDE three-host release, 0.34.2 or newer.");
                    foreach(string required in new[]{"codex/dist/cli.mjs","codex/dist/server.mjs","codex/dist/dashboard/index.html",
                        "antigravity/dist/server.mjs","dsh/server.mjs"})
                        if(!File.Exists(Path.Combine(stage,required)))throw new InvalidDataException("Incomplete server package.");
                    string id=version+"-"+hash.Substring(0,16);
                    string final=Path.Combine(parent,id);
                    if (Directory.Exists(final)) throw new InvalidDataException("That exact build is already installed.");
                    Directory.Move(stage,final);
                    Activate(id);
                    return version;
                } finally {
                    if (Directory.Exists(stage)) Directory.Delete(stage,true);
                }
            }
        }
    }
}

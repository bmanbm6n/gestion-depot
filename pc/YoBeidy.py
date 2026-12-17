"""
Yo Beidy : version PC (.exe)

Affiche la même application que sur téléphone (dossier « app »), mais les
données sont enregistrées dans un vrai fichier :  depot_donnees.json
(à côté du programme), avec une copie automatique chaque jour dans le
dossier « sauvegardes ». Vider le navigateur n'efface rien.

Fonctionnement : le programme lance un petit serveur local (127.0.0.1) qui
sert l'application et lit / écrit le fichier de données. La fenêtre
(pywebview + WebView2) affiche simplement cette adresse. Si la fenêtre ne
peut pas s'ouvrir, l'application s'ouvre dans le navigateur (Edge/Chrome).
Option :  YoBeidy.exe --navigateur   (ouvre directement dans le navigateur)
          YoBeidy.exe --debug        (outils de développement)

Lancer :  python YoBeidy.py      (ou YoBeidy.exe après création)
"""
import json
import os
import secrets
import threading
import time
import shutil
import sqlite3
import sys
from datetime import date, datetime

NOM_FICHIER = "depot_donnees.json"
GARDER_SAUVEGARDES = 60


def dossier_programme():
    if getattr(sys, "frozen", False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))


def dossier_donnees():
    """À côté du programme si on peut y écrire, sinon Documents\\GestionDepot."""
    d = dossier_programme()
    try:
        test = os.path.join(d, ".test_ecriture")
        with open(test, "w") as f:
            f.write("ok")
        os.remove(test)
        return d
    except OSError:
        d = os.path.join(os.path.expanduser("~"), "Documents", "GestionDepot")
        os.makedirs(d, exist_ok=True)
        return d


# ---------------------------------------------------------------- reprise v1
TYPES_V1 = {"ENTREE": "E", "VENTE_GROS": "G", "VENTE_DETAIL": "D",
            "AJUST_PLUS": "A+", "AJUST_MOINS": "A-"}


def convertir_v1(chemin_db):
    """Lit l'ancien depot.db (version 1) et renvoie les données au nouveau format."""
    cx = sqlite3.connect(chemin_db)
    cx.row_factory = sqlite3.Row
    produits = [{"id": r["id"], "nom": r["nom"], "cat": r["categorie"] or "",
                 "upc": int(r["unites_par_colis"]), "prix": float(r["prix_detail_unite"]),
                 "seuil": float(r["seuil_colis"]), "actif": bool(r["actif"])}
                for r in cx.execute("SELECT * FROM produits")]
    dec = max([p["id"] for p in produits] + [0])
    mvts = [{"id": dec + r["id"], "d": r["date"], "p": r["produit_id"],
             "t": TYPES_V1.get(r["type"], "A+"), "u": int(r["unites"]),
             "m": float(r["montant"] or 0), "c": r["tiers"] or "", "n": r["note"] or "",
             "par": "admin"} for r in cx.execute("SELECT * FROM mouvements ORDER BY id")]
    cx.close()
    return {"v": 2, "seq": max([dec] + [m["id"] for m in mvts]) + 1, "P": produits,
            "M": mvts, "J": [], "C": [], "U": None,
            "cfg": {"nom": "Yo Beidy", "delai": 10, "inactif": 15}}


# ---------------------------------------------------------------- API pour la page
class Api:
    """Fonctions appelées par l'application, à travers le serveur local (/api/...)."""

    def __init__(self, dossier):
        self._dossier = dossier
        self._fichier = os.path.join(dossier, NOM_FICHIER)
        self._dossier_sauv = os.path.join(dossier, "sauvegardes")
        self._fenetre = None
        self._verrou_ecriture = threading.Lock()
        self._reprise_v1()

    def _reprise_v1(self):
        ancien = os.path.join(self._dossier, "depot.db")
        if os.path.exists(self._fichier) or not os.path.exists(ancien):
            return
        try:
            donnees = convertir_v1(ancien)
            self._ecrire_fichier(json.dumps(donnees, ensure_ascii=False))
        except Exception:  # noqa: BLE001 - l'ancienne base reste intacte
            pass

    def _ecrire_fichier(self, texte):
        tmp = self._fichier + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(texte)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, self._fichier)  # écriture atomique : jamais de fichier à moitié écrit

    def _sauvegarde_du_jour(self):
        os.makedirs(self._dossier_sauv, exist_ok=True)
        cible = os.path.join(self._dossier_sauv, f"depot_{date.today():%Y-%m-%d}.json")
        if not os.path.exists(cible) and os.path.exists(self._fichier):
            shutil.copy2(self._fichier, cible)
        anciens = sorted(f for f in os.listdir(self._dossier_sauv)
                         if f.startswith("depot_") and f.endswith(".json"))
        for f in anciens[:-GARDER_SAUVEGARDES]:
            try:
                os.remove(os.path.join(self._dossier_sauv, f))
            except OSError:
                pass

    # -- appelées depuis la page
    def lire(self):
        if not os.path.exists(self._fichier):
            return None
        with open(self._fichier, encoding="utf-8") as f:
            return f.read()

    def ecrire(self, texte):
        try:
            json.loads(texte)  # on n'enregistre jamais un contenu invalide
            with self._verrou_ecriture:
                self._ecrire_fichier(texte)
                self._sauvegarde_du_jour()
            return True
        except Exception as e:  # noqa: BLE001
            return f"ERREUR: {e}"

    def sauvegarde_securite(self, nom, contenu):
        """Copie complète faite juste avant un effacement des données."""
        json.loads(contenu)
        os.makedirs(self._dossier_sauv, exist_ok=True)
        chemin = os.path.join(self._dossier_sauv, os.path.basename(nom))
        with open(chemin, "w", encoding="utf-8") as f:
            f.write(contenu)
        return chemin

    def infos(self):
        return {"fichier": self._fichier, "sauvegardes": self._dossier_sauv}

    def enregistrer_sous(self, nom, contenu):
        nom = os.path.basename(nom)
        if self._fenetre is not None:
            import webview
            res = self._fenetre.create_file_dialog(webview.SAVE_DIALOG, directory=self._dossier,
                                                  save_filename=nom)
            if not res:
                return None
            chemin = res if isinstance(res, str) else res[0]
        else:  # mode navigateur : enregistré dans le dossier « exports »
            os.makedirs(os.path.join(self._dossier, "exports"), exist_ok=True)
            chemin = os.path.join(self._dossier, "exports", nom)
        mode = "utf-8-sig" if nom.lower().endswith(".csv") else "utf-8"
        with open(chemin, "w", encoding=mode, newline="") as f:
            f.write(contenu.lstrip("﻿"))
        return chemin

    def ouvrir_dossier(self):
        if sys.platform.startswith("win"):
            os.startfile(self._dossier)  # noqa: S606
        return self._dossier


def verrou(dossier):
    """Empêche d'ouvrir le programme deux fois (les données se mélangeraient)."""
    f = open(os.path.join(dossier, ".verrou"), "w")
    try:
        if sys.platform.startswith("win"):
            import msvcrt
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        return None
    return f


def message(texte):
    if sys.platform.startswith("win"):
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, texte, "Yo Beidy", 0x40)
    else:
        print(texte)


WEBVIEW2_GUID = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
LIEN_WEBVIEW2 = "https://developer.microsoft.com/microsoft-edge/webview2/"


def webview2_installe():
    """WebView2 (composant Microsoft qui affiche l'application) est-il présent ?"""
    if not sys.platform.startswith("win"):
        return True
    import winreg
    cles = [(winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_GUID}"),
            (winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_GUID}"),
            (winreg.HKEY_CURRENT_USER, rf"Software\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_GUID}")]
    for racine, cle in cles:
        try:
            with winreg.OpenKey(racine, cle) as k:
                version, _ = winreg.QueryValueEx(k, "pv")
                if version and version != "0.0.0.0":
                    return True
        except OSError:
            pass
    return False


def journal_erreur(dossier, texte):
    try:
        with open(os.path.join(dossier, "yobeidy_erreurs.txt"), "a", encoding="utf-8") as f:
            f.write(f"\n===== {datetime.now():%Y-%m-%d %H:%M:%S} =====\n{texte}\n")
    except OSError:
        pass


def dossier_app():
    """Le dossier « app » à côté du programme (pour les mises à jour), sinon la copie intégrée."""
    for base in (dossier_programme(), getattr(sys, "_MEIPASS", "")):
        if base and os.path.exists(os.path.join(base, "app", "index.html")):
            return os.path.join(base, "app")
    return None


POWERSHELL_NOTIF = r"""
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$x = New-Object Windows.Data.Xml.Dom.XmlDocument
$x.LoadXml('<toast><visual><binding template="ToastGeneric"><text></text><text></text></binding></visual><audio src="ms-winsoundevent:Notification.Reminder"/></toast>')
$t = $x.GetElementsByTagName('text')
$t.Item(0).AppendChild($x.CreateTextNode($env:YB_TITRE)) | Out-Null
$t.Item(1).AppendChild($x.CreateTextNode($env:YB_TEXTE)) | Out-Null
$id = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($x))
"""


def notifier_windows(titre, texte):
    """Affiche une notification Windows (coin en bas à droite). Le texte passe par
    des variables d'environnement : rien n'est interprété par PowerShell."""
    if sys.platform != "win32":
        return False
    import subprocess
    env = dict(os.environ, YB_TITRE=str(titre)[:200], YB_TEXTE=str(texte)[:500])
    r = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", POWERSHELL_NOTIF],
        env=env, capture_output=True, timeout=30,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "replace")[-300:] or "PowerShell a échoué")
    return True


def creer_serveur(api, racine, jeton):
    """Petit serveur local : sert l'application et lit/écrit le fichier de données."""
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
    etat = {"dernier_contact": time.time()}

    class Gestionnaire(SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=racine, **k)

        def log_message(self, *a):  # pas de console
            pass

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def _json(self, obj, code=200):
            corps = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(corps)))
            self.end_headers()
            self.wfile.write(corps)

        def _autorise(self):
            return secrets.compare_digest(self.headers.get("X-Jeton", ""), jeton)

        def _api(self, nom, donnees):
            etat["dernier_contact"] = time.time()
            if nom == "ping":
                return {"ok": True}
            if nom == "lire":
                return {"ok": True, "donnees": api.lire()}
            if nom == "infos":
                return api.infos()
            if nom == "ouvrir_dossier":
                return {"chemin": api.ouvrir_dossier()}
            if nom == "ecrire":
                r = api.ecrire(donnees["texte"])
                return {"ok": r is True, "erreur": None if r is True else r}
            if nom == "enregistrer_sous":
                return {"chemin": api.enregistrer_sous(donnees["nom"], donnees["contenu"])}
            if nom == "notifier":
                return {"ok": notifier_windows(donnees.get("titre", ""), donnees.get("texte", ""))}
            if nom == "sauvegarde_securite":
                return {"chemin": api.sauvegarde_securite(donnees["nom"], donnees["contenu"])}
            return None

        def _traiter(self, methode):
            chemin = self.path.split("?")[0]
            if not chemin.startswith("/api/"):
                if methode == "GET":
                    return super().do_GET()
                return self._json({"erreur": "inconnu"}, 404)
            if not self._autorise():
                return self._json({"erreur": "accès refusé"}, 403)
            donnees = {}
            if methode == "POST":
                n = int(self.headers.get("Content-Length") or 0)
                brut = self.rfile.read(n).decode("utf-8") if n else ""
                donnees = json.loads(brut) if brut else {}
            try:
                r = self._api(chemin[5:], donnees)
            except Exception as e:  # noqa: BLE001
                journal_erreur(api._dossier, f"API {chemin} : {e!r}")
                return self._json({"ok": False, "erreur": str(e)}, 500)
            if r is None:
                return self._json({"erreur": "inconnu"}, 404)
            return self._json(r)

        def do_GET(self):
            self._traiter("GET")

        def do_POST(self):
            self._traiter("POST")

    serveur = ThreadingHTTPServer(("127.0.0.1", 0), Gestionnaire)
    serveur.daemon_threads = True
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    return serveur, etat


def trouver_navigateur():
    """Nouvel Edge (Chromium) ou Chrome. L'ancien Edge de Windows 10 (2020) est trop vieux."""
    bases = [os.environ.get(v, "") for v in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    for base in filter(None, bases):
        for chemin in (("Microsoft", "Edge", "Application", "msedge.exe"),
                       ("Google", "Chrome", "Application", "chrome.exe")):
            exe = os.path.join(base, *chemin)
            if os.path.exists(exe):
                return exe
    return None


def mode_navigateur(url, etat):
    """Ouvre l'application dans Edge/Chrome ; le programme s'arrête quand la page est fermée."""
    import webbrowser
    if sys.platform.startswith("win"):
        nav = trouver_navigateur()
        if nav is None:
            message("Pour afficher Yo Beidy, ce PC a besoin d'un composant gratuit de Microsoft :\n"
                    "« WebView2 Runtime »  (ou le nouveau navigateur Microsoft Edge).\n\n"
                    "Ce Windows (2020) ne l'a pas encore.\n\n"
                    "Installez « WebView2 Runtime » (programme d'installation autonome x64),\n"
                    "puis relancez Yo Beidy. La page de téléchargement va s'ouvrir.")
            webbrowser.open(LIEN_WEBVIEW2)
            return
        import subprocess
        subprocess.Popen([nav, f"--app={url}", "--new-window"])
    else:
        webbrowser.open(url)
    etat["dernier_contact"] = time.time()
    while time.time() - etat["dernier_contact"] < 90:  # la page envoie un signal toutes les 20 s
        time.sleep(5)


def main():
    dossier = dossier_donnees()
    try:
        racine = dossier_app()
        if racine is None:
            message("Le dossier « app » est introuvable.\n\nIl doit être dans le même dossier que "
                    f"YoBeidy.exe :\n{dossier_programme()}")
            return
        le_verrou = verrou(dossier)
        if le_verrou is None:
            message("Yo Beidy est déjà ouvert.\nRegardez dans la barre des tâches.\n\n"
                    "Si rien n'est ouvert, attendez 2 minutes ou redémarrez le PC.")
            return
        api = Api(dossier)
        jeton = secrets.token_hex(16)
        serveur, etat = creer_serveur(api, racine, jeton)
        url = f"http://127.0.0.1:{serveur.server_address[1]}/index.html?pc={jeton}"
        if "--navigateur" in sys.argv:
            return mode_navigateur(url, etat)
        try:
            if not webview2_installe():
                raise RuntimeError("WebView2 absent")
            import webview
            fenetre = webview.create_window("Yo Beidy", url=url, width=1250, height=800,
                                            min_size=(900, 600))
            api._fenetre = fenetre
            webview.start(gui="edgechromium", private_mode=False, debug="--debug" in sys.argv)
        except Exception:  # noqa: BLE001 - pas de fenêtre : on passe par le navigateur
            import traceback
            journal_erreur(dossier, "Fenêtre impossible, ouverture dans le navigateur.\n"
                           + traceback.format_exc())
            mode_navigateur(url, etat)
    except Exception:  # noqa: BLE001
        import traceback
        journal_erreur(dossier, traceback.format_exc())
        message("Yo Beidy n'a pas pu démarrer.\n\nLe détail de l'erreur est dans le fichier :\n"
                f"{os.path.join(dossier, 'yobeidy_erreurs.txt')}\n\nEnvoyez ce fichier pour obtenir de l'aide.")


if __name__ == "__main__":
    main()

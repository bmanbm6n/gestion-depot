"""
Reprise des données de l'ANCIENNE version PC (GestionDepot.exe / depot.db)
vers la nouvelle application (fichier de sauvegarde .json à restaurer).

Utilisation (sur le PC où se trouve depot.db, Python installé) :
    python convertir_ancienne_version_pc.py  chemin\\vers\\depot.db

Le fichier  reprise_depot_AAAA-MM-JJ.json  est créé à côté.
Ensuite, dans la nouvelle application (connecté en administrateur) :
    Paramètres > Restaurer > choisir ce fichier,
puis choisir les mots de passe administrateur et gérant.
"""
import json
import os
import sqlite3
import sys
from datetime import date

TYPES = {"ENTREE": "E", "VENTE_GROS": "G", "VENTE_DETAIL": "D",
         "AJUST_PLUS": "A+", "AJUST_MOINS": "A-"}


def convertir(chemin_db):
    cx = sqlite3.connect(chemin_db)
    cx.row_factory = sqlite3.Row
    produits = []
    for r in cx.execute("SELECT * FROM produits"):
        produits.append({
            "id": r["id"], "nom": r["nom"], "cat": r["categorie"] or "",
            "upc": int(r["unites_par_colis"]), "prix": float(r["prix_detail_unite"]),
            "seuil": float(r["seuil_colis"]), "actif": bool(r["actif"]),
        })
    decalage = max([p["id"] for p in produits] + [0])  # identifiants uniques
    mouvements = []
    for r in cx.execute("SELECT * FROM mouvements ORDER BY id"):
        mouvements.append({
            "id": decalage + r["id"], "d": r["date"], "p": r["produit_id"],
            "t": TYPES.get(r["type"], "A+"), "u": int(r["unites"]),
            "m": float(r["montant"] or 0), "c": r["tiers"] or "", "n": r["note"] or "",
            "par": "admin",
        })
    cx.close()
    seq = max([decalage] + [m["id"] for m in mouvements]) + 1
    return {"v": 2, "seq": seq, "P": produits, "M": mouvements, "J": [], "C": [],
            "U": None, "cfg": {"nom": "Gestion Dépôt de Boissons", "delai": 10, "inactif": 15}}


def main():
    chemin = sys.argv[1] if len(sys.argv) > 1 else "depot.db"
    if not os.path.exists(chemin):
        print(f"Fichier introuvable : {chemin}")
        print("Utilisation : python convertir_ancienne_version_pc.py chemin\\vers\\depot.db")
        input("Appuyez sur Entrée pour fermer...")
        return
    donnees = convertir(chemin)
    sortie = os.path.join(os.path.dirname(os.path.abspath(chemin)),
                          f"reprise_depot_{date.today():%Y-%m-%d}.json")
    with open(sortie, "w", encoding="utf-8") as f:
        json.dump(donnees, f, ensure_ascii=False)
    print(f"{len(donnees['P'])} produits et {len(donnees['M'])} opérations repris.")
    print(f"Fichier créé : {sortie}")
    print("Dans la nouvelle application : Paramètres > Restaurer > choisir ce fichier.")
    input("Appuyez sur Entrée pour fermer...")


if __name__ == "__main__":
    main()

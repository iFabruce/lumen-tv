# Sécurité

Seule la dernière version reçoit des correctifs.

**N’ouvrez pas d’issue publique pour une faille.** Utilisez le [signalement privé](https://github.com/iFabruce/lumen-tv/security/advisories/new) : décrivez le problème, comment le reproduire et ses conséquences.

*English: please report vulnerabilities privately with the link above, never in a public issue.*

## Bon à savoir

- Le serveur local n’écoute que sur `127.0.0.1` et refuse les demandes venant d’autres sites.
- Sur Android, le compte est chiffré avec une clé du Keystore. Sur Windows et dans la version navigateur, il est enregistré **en clair** dans un fichier de votre ordinateur.
- Entre le téléphone et la TV, les échanges restent sur le réseau local mais ne sont pas chiffrés.
- Beaucoup de serveurs Xtream utilisent `http` : identifiants et flux circulent alors sans chiffrement jusqu’au fournisseur.

# salsa-entrees

## Version bar + suivi en direct (branche de test)

- `index.html` reste la caisse des entrées, avec la conservation de la soirée en cours jusqu'à son archivage explicite.
- `bar.html` est la caisse indépendante du bar : sélection tactile d’une boisson, fenêtre de choix TWINT/Carte/Cash/Gratuit, quantités et ajout facultatif d’une autre boisson, prix modifiables, journal, annulations, comptage des pièces et billets à l’ouverture et après service, contrôle des écarts, archives et export CSV. Tarifs initiaux : Mojito, Rhum coca, Whisky coca, Gin tonic, Malibu ananas, Vodka pomme, Passoa orange et Autre à 10 CHF ; Corona 6 CHF et Shoot 8 CHF sur une ligne, Café et Chewing-gum à 2 CHF sur la ligne suivante.
- Les ventes et les tarifs du bar restent stockés dans le navigateur de sa tablette, séparément de la caisse des entrées. Exporter le CSV régulièrement ; ne pas effacer les données du navigateur.
- Les boutons de paiement **enregistrent** un paiement déjà reçu sur le terminal ou via TWINT ; ils ne déclenchent aucun encaissement ni remboursement. Gratuit (toujours en dernière position) comptabilise les consommations des professeurs et invités qui ne paient pas, sans augmenter les recettes. Le bilan distingue les quantités payées et gratuites pour chaque boisson.

### Suivre les deux caisses sur le téléphone

1. Sur la tablette à l'entrée, ouvrir la caisse et activer « Suivi » comme auparavant.
2. Sur la tablette du bar, ouvrir `bar.html` (lien Bar dans l'application), sélectionner le **même nom de soirée** et activer « Suivi ».
3. Scanner les deux QR codes sur le même téléphone et dans le même navigateur, ou ouvrir le premier lien puis coller le second avec « Associer ».
4. Le téléphone conserve les deux liens. Il affiche les entrées, les consommations, les deux chiffres d'affaires, les moyens de paiement et le total global uniquement lorsque le nom et la date des soirées correspondent. Un indicateur distingue les données récentes des données en attente.
5. Ne pas partager les liens de suivi : ils contiennent le code unique utilisé par le suivi existant.

Le suivi utilise les mêmes champs et la même API Firebase que la version d'origine, avec deux identifiants aléatoires indépendants. Il ne modifie pas les paramètres Firebase.

### Vérifications avant déploiement

- Tester l'entrée, le bar et le téléphone avec des ventes fictives ; comparer les totaux et annuler les tests.
- Vérifier la connexion réelle des deux suivis Firebase (les tests automatisés locaux utilisent des réponses simulées).
- Avant de mettre à jour, sur la tablette d’entrée : Stats → Tout → Exporter en CSV. La branche conserve exactement les mêmes clés de stockage et formats ; la nouvelle version ajoute une sauvegarde JSON complète (session, historique et tarifs).
- Vérifier que les données d'une soirée non clôturée restent présentes après un rechargement le lendemain.
- Une fois prêt, archiver explicitement chaque caisse avec « Nouvelle soirée ».

Tests de logique avec stockage, interface et Firebase simulés (Node.js 20 ou plus) : `node tests/smoke.cjs`.

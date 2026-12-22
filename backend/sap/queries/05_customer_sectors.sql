-- QualityHub – Customer Sectors (BP Properties)
-- Output columns: CustomerCode, Sector
-- One row per customer and ticked sector. The sectors are BP Properties 7-15 on the customer card
-- (OCRD.QryGroup7..15, names in OCQG). A customer can have more than one sector.
-- If the company adds a new sector property, add its number to the VALUES list.
SELECT T0.CardCode AS CustomerCode, G.GroupName AS Sector
FROM OCRD T0
CROSS APPLY (VALUES (7,T0.QryGroup7),(8,T0.QryGroup8),(9,T0.QryGroup9),
  (10,T0.QryGroup10),(11,T0.QryGroup11),(12,T0.QryGroup12),
  (13,T0.QryGroup13),(14,T0.QryGroup14),(15,T0.QryGroup15)) P(Code, Flag)
INNER JOIN OCQG G ON G.GroupCode = P.Code
WHERE T0.CardType = 'C' AND P.Flag = 'Y'
ORDER BY T0.CardCode

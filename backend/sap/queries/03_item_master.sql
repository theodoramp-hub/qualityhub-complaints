-- QualityHub – Item Master
-- Output columns: ItemCode, ItemName, ItemGroup, SupplierCode
SELECT T0.[ItemCode] AS [ItemCode], T0.[ItemName] AS [ItemName], T1.[ItmsGrpNam] AS [ItemGroup], T0.[CardCode] AS [SupplierCode] FROM OITM T0 LEFT JOIN OITB T1 ON T0.[ItmsGrpCod] = T1.[ItmsGrpCod] ORDER BY T0.[ItemCode]

/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/mimo_points.json`.
 */
export type MimoPoints = {
  "address": "HQ6GREfc4MPH59sSMPV5yxn8aqYEmk1gr1DyDmbwBd3i",
  "metadata": {
    "name": "mimoPoints",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Mimo points: minted for valid reviews, burned in the shop"
  },
  "instructions": [
    {
      "name": "buyItem",
      "docs": [
        "Buys a cosmetic (fur, accessory). It burns the item's price, and the user owns the item from then on."
      ],
      "discriminator": [
        80,
        82,
        193,
        201,
        216,
        27,
        70,
        184
      ],
      "accounts": [
        {
          "name": "payer",
          "docs": [
            "The sponsor pays the fee and the rent of the ownership record."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "user",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "writable": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "item",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  116,
                  101,
                  109
                ]
              },
              {
                "kind": "arg",
                "path": "itemId"
              }
            ]
          }
        },
        {
          "name": "owned",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  111,
                  119,
                  110,
                  101,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "user"
              },
              {
                "kind": "arg",
                "path": "itemId"
              }
            ]
          }
        },
        {
          "name": "member",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "userPoints",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "user"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "itemId",
          "type": "string"
        }
      ]
    },
    {
      "name": "buyTreat",
      "docs": [
        "Buys a treat (snack, boba). It burns the price each time; nothing is kept but the count."
      ],
      "discriminator": [
        147,
        203,
        172,
        253,
        254,
        220,
        126,
        141
      ],
      "accounts": [
        {
          "name": "user",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "writable": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "item",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  116,
                  101,
                  109
                ]
              },
              {
                "kind": "arg",
                "path": "itemId"
              }
            ]
          }
        },
        {
          "name": "member",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "userPoints",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "user"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "itemId",
          "type": "string"
        }
      ]
    },
    {
      "name": "initialize",
      "docs": [
        "Sets up the program once. Only the program's upgrade authority can call it.",
        "The mint must already exist, with 0 decimals and this config as its mint authority."
      ],
      "discriminator": [
        175,
        175,
        109,
        31,
        13,
        152,
        155,
        237
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "program",
          "address": "HQ6GREfc4MPH59sSMPV5yxn8aqYEmk1gr1DyDmbwBd3i"
        },
        {
          "name": "programData"
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "authority",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "recordReview",
      "docs": [
        "Records a valid review or story and mints its points to the user's wallet.",
        "review_hash: sha256 of the review content. product_id: the product the review is about."
      ],
      "discriminator": [
        1,
        141,
        23,
        217,
        227,
        152,
        34,
        226
      ],
      "accounts": [
        {
          "name": "authority",
          "docs": [
            "The sponsor: it attests the review and pays the fee and the rent."
          ],
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "writable": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "user"
        },
        {
          "name": "member",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "review",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "arg",
                "path": "reviewHash"
              }
            ]
          }
        },
        {
          "name": "userPoints",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "user"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "reviewHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "productId",
          "type": "string"
        },
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "setAuthority",
      "docs": [
        "Gives the minting and catalog rights to a new key (for example a new sponsor key)."
      ],
      "discriminator": [
        133,
        250,
        37,
        21,
        110,
        163,
        26,
        121
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "newAuthority",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "setItem",
      "docs": [
        "Adds a shop item, or changes its price or state. Cosmetics are bought once; treats can be bought again."
      ],
      "discriminator": [
        5,
        90,
        79,
        213,
        139,
        85,
        177,
        137
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "item",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  116,
                  101,
                  109
                ]
              },
              {
                "kind": "arg",
                "path": "itemId"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "itemId",
          "type": "string"
        },
        {
          "name": "price",
          "type": "u64"
        },
        {
          "name": "consumable",
          "type": "bool"
        },
        {
          "name": "active",
          "type": "bool"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "item",
      "discriminator": [
        92,
        157,
        163,
        130,
        72,
        254,
        86,
        216
      ]
    },
    {
      "name": "member",
      "discriminator": [
        54,
        19,
        162,
        21,
        29,
        166,
        17,
        198
      ]
    },
    {
      "name": "owned",
      "discriminator": [
        43,
        23,
        30,
        248,
        213,
        34,
        67,
        112
      ]
    },
    {
      "name": "review",
      "discriminator": [
        124,
        63,
        203,
        215,
        226,
        30,
        222,
        15
      ]
    }
  ],
  "events": [
    {
      "name": "itemBought",
      "discriminator": [
        164,
        239,
        51,
        167,
        116,
        135,
        31,
        189
      ]
    },
    {
      "name": "reviewRecorded",
      "discriminator": [
        196,
        49,
        155,
        134,
        95,
        203,
        1,
        68
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "badMint",
      "msg": "The mint must have 0 decimals, no freeze authority, and the config as mint authority"
    },
    {
      "code": 6001,
      "name": "notAdmin",
      "msg": "Only the program's upgrade authority can initialize"
    },
    {
      "code": 6002,
      "name": "notAuthority",
      "msg": "Only the config authority can do this"
    },
    {
      "code": 6003,
      "name": "badId",
      "msg": "The id is empty, too long, or has characters other than a-z, 0-9 and -"
    },
    {
      "code": 6004,
      "name": "badKind",
      "msg": "The kind must be 0 (review) or 1 (story)"
    },
    {
      "code": 6005,
      "name": "badAmount",
      "msg": "The amount must be more than 0 and not more than the limit"
    },
    {
      "code": 6006,
      "name": "itemOff",
      "msg": "This item is not for sale now"
    },
    {
      "code": 6007,
      "name": "wrongKind",
      "msg": "Use buy_item for cosmetics and buy_treat for treats"
    },
    {
      "code": 6008,
      "name": "notEnoughPoints",
      "msg": "Not enough points"
    },
    {
      "code": 6009,
      "name": "overflow",
      "msg": "A counter overflowed"
    }
  ],
  "types": [
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "docs": [
              "The key that attests reviews and edits the catalog. Today it is the sponsor key on the server."
            ],
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "reviews",
            "type": "u64"
          },
          {
            "name": "minted",
            "type": "u64"
          },
          {
            "name": "burned",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "item",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "id",
            "type": "string"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "consumable",
            "type": "bool"
          },
          {
            "name": "active",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "itemBought",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "itemId",
            "type": "string"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "consumable",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "member",
      "docs": [
        "One per wallet. It counts what the user shared and spent."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "reviews",
            "type": "u32"
          },
          {
            "name": "stories",
            "type": "u32"
          },
          {
            "name": "treats",
            "type": "u32"
          },
          {
            "name": "earned",
            "type": "u64"
          },
          {
            "name": "spent",
            "type": "u64"
          },
          {
            "name": "lastAt",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "owned",
      "docs": [
        "Proof that a wallet owns a cosmetic. It exists once per wallet and item."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "itemId",
            "type": "string"
          },
          {
            "name": "at",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "review",
      "docs": [
        "One per review. The text stays off chain; its hash pins it, so it cannot be edited later."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "hash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "productId",
            "type": "string"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "at",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "reviewRecorded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "productId",
            "type": "string"
          },
          {
            "name": "reviewHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    }
  ]
};

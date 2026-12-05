// Weekly lineup slots: 1 WK + 3 BAT + 3 BOWL + 2 AR + 2 FLEX.
// WK can fill BAT slots. BAT cannot fill WK slots.
// Slot definitions: slotId, label, eligibleRoles
export const SLOT_DEFINITIONS = [
  { id: "wk1",   label: "WK",     eligible: ["WK"]                           },
  { id: "bat1",  label: "BAT 1",  eligible: ["BAT", "WK"]                    },
  { id: "bat2",  label: "BAT 2",  eligible: ["BAT", "WK"]                    },
  { id: "bat3",  label: "BAT 3",  eligible: ["BAT", "WK"]                    },
  { id: "bowl1", label: "BOWL 1", eligible: ["BOWL"]                          },
  { id: "bowl2", label: "BOWL 2", eligible: ["BOWL"]                          },
  { id: "bowl3", label: "BOWL 3", eligible: ["BOWL"]                          },
  { id: "ar1",   label: "AR 1",   eligible: ["ALR", "ALLROUND"]               },
  { id: "ar2",   label: "AR 2",   eligible: ["ALR", "ALLROUND"]               },
  { id: "flex1", label: "FLEX 1", eligible: ["BAT","BOWL","ALR","ALLROUND","WK"] },
  { id: "flex2", label: "FLEX 2", eligible: ["BAT","BOWL","ALR","ALLROUND","WK"] },
];
